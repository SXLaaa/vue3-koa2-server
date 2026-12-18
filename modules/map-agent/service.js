/** @Description: 处理二维地图定位与示例采样点的自然语言查询，生成地图结果。 */
const { places, dateInMonth, findSamples } = require("./samples");
const { interpretSampleQuery } = require("./provider");

const shanghaiDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", dateStyle: "short" });
const allSamples = /^(显示|查看|查)?(全部|所有)(采样点|样点)[。？]?$/;

function readPlace(message) {
  const place = ["胶州", "黄岛", "西海岸", "即墨", "青岛"].find((name) => message.includes(name));
  return place === "西海岸" ? "黄岛" : place || "";
}

function readSampleQuery(message, today, region) {
  if (!/样点|采样|点位/.test(message) || (!region && !allSamples.test(message))) return null;
  if (/上个?月/.test(message)) {
    return { region, from: dateInMonth(today, -1, 1), to: dateInMonth(today, 0, 0) };
  }
  if (/本月|这个月/.test(message)) {
    return { region, from: dateInMonth(today, 0, 1), to: today };
  }
  const [from = "", to = from] = message.match(/\d{4}-\d{2}-\d{2}/g) || [];
  return { region, from, to };
}

function isDate(value) {
  if (value === "") return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value);
}

function validQuery(query) {
  return query && (query.region === "" || Object.keys(places).includes(query.region))
    && isDate(query.from) && isDate(query.to) && (!query.from || !query.to || query.from <= query.to);
}

async function askMapAgent(message, now = new Date(), interpret = interpretSampleQuery) {
  const today = shanghaiDate.format(now);
  const region = readPlace(message);
  const answer = { source: "sample", mode: "rules", items: [], query: null };
  if (region && /定位|飞到|地图上看/.test(message) && !/样点|采样|点位/.test(message)) {
    return { ...answer, text: `已定位到${region}。`, center: { name: region, ...places[region] } };
  }

  const ruleQuery = readSampleQuery(message, today, region);
  if (ruleQuery && !validQuery(ruleQuery)) {
    return { ...answer, text: "日期范围不正确，请用 YYYY-MM-DD 格式输入，起始日应早于或等于截止日。" };
  }

  let modelQuery;
  try {
    modelQuery = await interpret(message, today);
  } catch (error) {
    // 模型不可用或未返回有效参数时，仍可查询示例数据。
  }
  if (!validQuery(modelQuery) || (!modelQuery.region && !allSamples.test(message))) modelQuery = null;

  const query = modelQuery || ruleQuery;
  if (!query) {
    return { ...answer, text: "目前可以定位青岛，或查询胶州、黄岛、即墨的示例采样点。可试试「查胶州上个月的采样点」。" };
  }

  const items = findSamples(query, today);
  const area = query.region || "青岛";
  const text = items.length ? `找到 ${items.length} 条${area}示例采样点。` : `没有找到符合条件的${area}示例采样点。`;
  return { ...answer, mode: modelQuery ? "model" : "rules", text, items, query };
}

module.exports = { askMapAgent };
