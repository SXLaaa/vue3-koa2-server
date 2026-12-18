/** @Description: 使用 DeepSeek 从问题中提取二维地图的只读查询条件。 */
const OpenAI = require("openai");

let localAiConfig = {};
try {
  localAiConfig = require("../../config/ai.local.js");
} catch (error) {
  // 本地没有配置时，由内置规则处理示例问题。
}

const apiKey = process.env.DEEPSEEK_API_KEY || localAiConfig.deepSeekApiKey;
const client = apiKey ? new OpenAI({
  apiKey,
  baseURL: "https://api.deepseek.com",
  timeout: 6000,
  maxRetries: 0,
}) : null;

const sampleTool = {
  type: "function",
  function: {
    name: "find_samples",
    description: "按青岛地区和日期检索示例采样点",
    parameters: {
      type: "object",
      properties: {
        region: { type: "string", enum: ["", "青岛", "胶州", "黄岛", "即墨"] },
        from: { type: "string", description: "起始日 YYYY-MM-DD，不限填空字符串" },
        to: { type: "string", description: "截止日 YYYY-MM-DD，不限填空字符串" },
      },
      required: ["region", "from", "to"],
      additionalProperties: false,
    },
  },
};

async function interpretSampleQuery(message, today) {
  if (!client) return null;
  const completion = await client.chat.completions.create({
    model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
    messages: [
      { role: "system", content: `北京时间今天是 ${today}。仅当用户要查看本地示例样点时调用工具，黄岛与西海岸视为一地。未支持的地区请勿调用。地区未知请勿推断，只有明确要看全部时地区填写空字符串。不要自行生成样点。` },
      { role: "user", content: message },
    ],
    tools: [sampleTool],
  });
  const call = completion.choices[0]?.message?.tool_calls?.[0];
  return call?.function?.name === sampleTool.function.name ? JSON.parse(call.function.arguments) : null;
}

module.exports = { interpretSampleQuery };
