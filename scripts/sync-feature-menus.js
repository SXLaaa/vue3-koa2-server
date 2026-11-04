const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Menu = require('../models/menuSchema');
const Role = require('../models/roleSchema');
const config = require('../config');

const featurePaths = [
  '/other-function',
  '/other-function/code-lab',
  '/PowerChart',
  '/DandelionPretext',
  '/imageWatermark',
  '/ai-tools',
  '/deepSeek',
  '/three/mapBox/mapBoxLayer',
];
const cesiumPaths = [
  '/three/cesium/cesium1',
  '/three/cesium/cesium2',
  '/three/cesium/cesiumLayer',
];

// 兼容 Compass 导出的带引号 CSV；不把记录中的逗号当作分隔符。
function readCsv(filename) {
  const text = fs.readFileSync(path.join(__dirname, '../数据', filename), 'utf8').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (char === ',' || char === '\n')) {
      row.push(cell.replace(/\r$/, ''));
      cell = '';
      if (char === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error(`CSV 引号未闭合：${filename}`);
  if (cell || row.length) rows.push([...row, cell.replace(/\r$/, '')]);
  const headers = rows.shift();
  return rows.map(values => {
    if (values.length !== headers.length) throw new Error(`CSV 列数不一致：${filename}`);
    return Object.fromEntries(headers.map((key, index) => [key, values[index]]));
  });
}

async function synchronize(apply) {
  const rows = readCsv('imooc-manager.menus.csv');
  const adminSeed = readCsv('imooc-manager.roles.csv').find(row => row.roleName === '管理员');
  if (!adminSeed) throw new Error('角色种子中缺少管理员');
  const seeds = featurePaths.map(routePath => {
    const matches = rows.filter(row => row.path === routePath);
    if (matches.length !== 1) throw new Error(`菜单种子路径必须唯一：${routePath}`);
    const row = matches[0];
    const menu = new Menu({
      _id: row._id,
      menuName: row.menuName,
      menuType: Number(row.menuType),
      menuState: Number(row.menuState),
      icon: row.icon,
      path: row.path,
      component: row.component,
      parentId: [row['parentId[0]'], row['parentId[1]']].filter(Boolean),
      createTime: new Date(row.createTime),
      updateTime: new Date(row.updateTime),
    });
    const error = menu.validateSync();
    if (error) throw error;
    return menu.toObject();
  });

  await mongoose.connect(process.env.MONGO_URI || config.URL, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  });
  try {
    const admin = await Role.findById(adminSeed._id);
    if (!admin) throw new Error('数据库缺少种子管理员角色，请先导入 roles.csv');
    const idMap = new Map();
    const planned = [];
    // 先核对全部记录，按实际路径复用已有菜单 ID，避免重跑生成重复入口。
    for (const seed of seeds) {
      const matches = await Menu.find({ path: seed.path });
      if (matches.length > 1) throw new Error(`数据库存在重复菜单路径，请先核对：${seed.path}`);
      const byId = await Menu.findById(seed._id);
      if (byId && byId.path !== seed.path) throw new Error(`菜单 ID 已被其他路径使用：${seed._id}`);
      const existing = matches[0];
      const id = existing ? existing._id : seed._id;
      idMap.set(String(seed._id), id);
      planned.push({
        ...seed,
        _id: id,
        parentId: (existing ? existing.parentId || [] : seed.parentId).filter(Boolean),
      });
    }
    for (const seed of planned) {
      for (const parent of seed.parentId) {
        if (idMap.has(String(parent))) continue;
        const parentSeed = rows.find(row => row._id === String(parent));
        if (!parentSeed || !parentSeed.path) continue;
        const parents = await Menu.find({ path: parentSeed.path });
        if (parents.length !== 1) throw new Error(`菜单父级路径必须唯一：${parentSeed.path}`);
        idMap.set(String(parent), parents[0]._id);
      }
      seed.parentId = seed.parentId.map(id => idMap.get(String(id)) || id);
      for (const parent of seed.parentId) {
        if (!planned.some(item => String(item._id) === String(parent)) && !await Menu.exists({ _id: parent })) {
          throw new Error(`菜单父级不存在：${seed.path}`);
        }
      }
    }
    // 已有页面沿用原分组时，不增加没有子页的目录入口。
    const parentIds = new Set(planned.flatMap(menu => menu.parentId.map(String)));
    const updates = planned.filter(menu => menu.component || parentIds.has(String(menu._id)));
    console.log(`${apply ? '应用' : '预览'}菜单同步，共 ${updates.length} 个新增/已有入口`);
    for (const seed of updates) console.log(`${seed.menuName} ${seed.path}`);
    if (!apply) return;

    for (const seed of updates) {
      const { _id, component, parentId, ...insertValues } = seed;
      await Menu.updateOne({ _id }, {
        $set: { component, parentId },
        $setOnInsert: insertValues,
      }, { upsert: true });
    }
    // 原 CSV 的 Windows 大写目录在 Linux 中不可用，修正已有 Cesium 页面组件路径。
    for (const routePath of cesiumPaths) {
      const seed = rows.find(row => row.path === routePath);
      if (seed) await Menu.updateMany({ path: routePath }, { $set: { component: seed.component } });
    }
    const checkedKeys = updates.filter(menu => menu.component).map(menu => String(menu._id));
    const halfCheckedKeys = [...new Set([
      ...updates.filter(menu => !menu.component).map(menu => String(menu._id)),
      ...updates.flatMap(menu => menu.parentId.map(String)),
    ])];
    await Role.updateOne({ _id: admin._id }, {
      $addToSet: {
        'permissionList.checkedKeys': { $each: checkedKeys },
        'permissionList.halfCheckedKeys': { $each: halfCheckedKeys },
      },
    });
    console.log('菜单和管理员权限同步完成，原有角色分配及菜单状态已保留');
  } finally {
    await mongoose.disconnect();
  }
}

synchronize(process.argv.includes('--apply')).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
