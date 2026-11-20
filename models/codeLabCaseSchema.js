/**
 * @Description: 代码练习台用例，按登录账号的数据库 ID 保存和查询。
 * @Date: 2026-11-20
 * @FilePath: /vue3-koa2-server/models/codeLabCaseSchema.js
 */
const mongoose = require("mongoose");

const codeLabCaseSchema = mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  title: { type: String, required: true, trim: true, maxlength: 80 },
  language: { type: String, required: true, enum: ["js", "ts", "react"] },
  html: { type: String, default: "" },
  css: { type: String, default: "" },
  script: { type: String, default: "" },
}, { timestamps: true });

// 列表按账号查询，修改时间相同的用例也保持固定顺序。
codeLabCaseSchema.index({ ownerId: 1, updatedAt: -1, _id: -1 });

module.exports = mongoose.model("CodeLabCase", codeLabCaseSchema, "code_lab_cases");
