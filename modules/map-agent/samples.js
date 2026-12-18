/** @Description: 二维地图问答使用的青岛示例点位和采样记录。 */
const places = {
  青岛: { longitude: 120.3826, latitude: 36.0671 },
  胶州: { longitude: 120.0335, latitude: 36.2647 },
  黄岛: { longitude: 120.1978, latitude: 35.9605 },
  即墨: { longitude: 120.4472, latitude: 36.3907 },
};

const samplePoints = [
  { id: "jz-01", name: "胶州样点 1", region: "胶州", longitude: 120.0226, latitude: 36.2512, monthOffset: -1, day: 5 },
  { id: "jz-02", name: "胶州样点 2", region: "胶州", longitude: 120.0987, latitude: 36.2961, monthOffset: -1, day: 16 },
  { id: "jz-03", name: "胶州样点 3", region: "胶州", longitude: 119.9952, latitude: 36.2944, monthOffset: 0, day: 1 },
  { id: "hd-01", name: "黄岛样点 1", region: "黄岛", longitude: 120.1298, latitude: 35.9598, monthOffset: -1, day: 12 },
  { id: "hd-02", name: "黄岛样点 2", region: "黄岛", longitude: 119.9995, latitude: 35.9021, monthOffset: 0, day: 1 },
  { id: "jm-01", name: "即墨样点 1", region: "即墨", longitude: 120.4308, latitude: 36.4115, monthOffset: -1, day: 18 },
  { id: "jm-02", name: "即墨样点 2", region: "即墨", longitude: 120.5133, latitude: 36.3795, monthOffset: 0, day: 1 },
];

function dateInMonth(today, monthOffset, day) {
  const [year, month] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + monthOffset, day)).toISOString().slice(0, 10);
}

function findSamples({ region, from, to }, today) {
  // 示例日期随月份变化，便于随时练习「上个月」查询。
  return samplePoints
    .map(({ monthOffset, day, ...point }) => ({ ...point, sampledAt: dateInMonth(today, monthOffset, day) }))
    .filter((point) => (!region || region === "青岛" || point.region === region)
      && (!from || point.sampledAt >= from) && (!to || point.sampledAt <= to));
}

module.exports = { places, dateInMonth, findSamples };
