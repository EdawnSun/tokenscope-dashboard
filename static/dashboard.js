"use strict";

const byId = id => document.getElementById(id);
const isPublicSnapshot = document.documentElement.hasAttribute("data-public-snapshot");
const number = new Intl.NumberFormat("zh-CN");
const compact = new Intl.NumberFormat("en", {notation:"compact", maximumFractionDigits:2});
const colors = ["#ed8551", "#486657", "#a1ae72", "#ccaa75", "#71878b"];
const dayMs = 86400000;
let days = "30";
let snapshot = null;
let loading = false;
let buckets = [];
let shares = [];
let chartLayout = null;

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function shanghaiDate(instant = new Date()) {
  return new Date(instant.getTime() + 8 * 3600000).toISOString().slice(0,10);
}
function shiftDate(date, daysToAdd) {
  return new Date(Date.parse(date + "T00:00:00Z") + daysToAdd * dayMs).toISOString().slice(0,10);
}
function spanLabel(from, to) { return from === to ? from : from + " — " + to; }
function percentage(value, total) {
  return total ? (value / total * 100).toFixed(1).replace(/\.0$/, "") + "%" : "—";
}
function setMetric(id, value) {
  const el = byId(id);
  el.textContent = compact.format(value);
  el.title = number.format(value) + " Token";
}
function options(id, values, placeholder) {
  const select = byId(id);
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ""));
  for (const value of [...new Set(values)].sort()) select.add(new Option(value, value));
  if (previous && [...select.options].some(option => option.value === previous)) select.value = previous;
}
function populateModels() {
  const source = byId("source-filter").value;
  const models = snapshot.events.filter(event => !source || event.source === source).map(event => event.model);
  options("model-filter", models, "全部模型");
}
function normalise(event) {
  if (!event || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)) return null;
  const parsed = Date.parse(event.date + "T00:00:00Z");
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0,10) !== event.date) return null;
  const result = {date:event.date, source:String(event.source || "未知来源"), model:String(event.model || "未知模型")};
  for (const key of ["input","output","cache_read","cache_write","reasoning","total"]) {
    const value = Number(event[key]);
    result[key] = Number.isFinite(value) && value >= 0 ? value : 0;
  }
  return result;
}
function blankTotals() { return {input:0,output:0,cache_read:0,cache_write:0,reasoning:0,total:0}; }
function accumulate(target, event) {
  for (const key of ["input","output","cache_read","cache_write","reasoning","total"]) target[key] += event[key];
}
function buildBuckets(events, from, to) {
  const span = Math.round((Date.parse(to) - Date.parse(from)) / dayMs) + 1;
  const unit = span <= 62 ? "day" : span <= 1750 ? "month" : "year";
  const length = {day:10,month:7,year:4}[unit];
  const map = new Map();
  const cursor = new Date(from + "T00:00:00Z");
  if (unit !== "day") cursor.setUTCDate(1);
  if (unit === "year") cursor.setUTCMonth(0);
  const endTime = Date.parse(to + "T00:00:00Z");
  while (cursor.getTime() <= endTime) {
    const key = cursor.toISOString().slice(0,length);
    map.set(key,{key,input:0,output:0});
    if (unit === "day") cursor.setUTCDate(cursor.getUTCDate() + 1);
    else if (unit === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
  }
  for (const event of events) {
    const bucket = map.get(event.date.slice(0,length));
    if (bucket) {bucket.input += event.input; bucket.output += event.output;}
  }
  byId("bucket-label").textContent = {day:"按日",month:"按月",year:"按年"}[unit];
  return [...map.values()];
}
function renderTrendRows() {
  const body = byId("trend-body");
  const fragment = document.createDocumentFragment();
  for (const entry of buckets) {
    const row = make("tr");
    for (const text of [entry.key, number.format(entry.input), number.format(entry.output)]) row.append(make("td","",text));
    fragment.append(row);
  }
  body.replaceChildren(fragment);
}
function renderModels(ranked, total) {
  const body = byId("models-body");
  body.replaceChildren();
  if (!ranked.length) {
    const row = make("tr");
    const cell = make("td","empty-cell","所选范围暂无模型用量");
    cell.colSpan = 6;
    row.append(cell); body.append(row);
  }
  const fragment = document.createDocumentFragment();
  for (const [name, stats] of ranked) {
    const row = make("tr");
    row.append(make("td","",name));
    for (const key of ["input","output","cache_read","total"]) row.append(make("td",key,number.format(stats[key])));
    row.append(make("td","",percentage(stats.total,total)));
    fragment.append(row);
  }
  body.append(fragment);
  const active = ranked.filter(([,stats]) => stats.total > 0);
  shares = active.slice(0,4).map(([name,stats]) => ({name,value:stats.total}));
  if (active.length > 4) shares.push({name:"其他模型",value:active.slice(4).reduce((sum,[,stats]) => sum + stats.total,0)});
  byId("model-count").textContent = number.format(active.length);
  const list = byId("share-legend");
  list.replaceChildren();
  shares.forEach((item,i) => {
    const line = make("li");
    const key = make("i","share-key");
    key.style.backgroundColor = colors[i];
    const name = make("span","name",item.name);
    name.title = item.name;
    line.append(key,name,make("span","part",percentage(item.value,total)));
    list.append(line);
  });
  if (!shares.length) list.append(make("li","empty-item","暂无模型用量"));
}
function renderSources(events) {
  const sourceList = byId("source-list");
  sourceList.replaceChildren();
  const totals = new Map();
  for (const event of events) totals.set(event.source,(totals.get(event.source) || 0) + event.total);
  const labels = {connected:isPublicSnapshot ? "已采集" : "已接入",empty:"暂无记录",missing:"未发现",error:"读取失败",partial:"部分可读"};
  const ordered = [...snapshot.sources].sort((a,b) => (totals.get(b.name) || 0) - (totals.get(a.name) || 0));
  for (const source of ordered) {
    const item = make("article","source-item");
    const head = make("div","source-head");
    const state = Object.hasOwn(labels,source.status) ? source.status : "";
    head.append(make("strong","",source.name),make("span","source-state " + state,labels[state] || "未知状态"));
    item.append(head);
    const known = totals.has(source.name) || ["connected","empty","partial"].includes(state);
    const total = totals.get(source.name) || 0;
    const metric = make("div","source-metric",known ? compact.format(total) : "—");
    if (known) metric.title = number.format(total) + " Token";
    metric.append(make("small","","Token"));
    item.append(metric);
    if (source.detail) item.append(make("p","",source.detail));
    sourceList.append(item);
  }
  if (!snapshot.sources.length) sourceList.append(make("p","muted-unit","尚未发现用量来源"));
  byId("source-count").textContent = String(snapshot.sources.length);
}
function canvasContext(id) {
  const canvas = byId(id);
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1,3);
  const width = Math.max(1,Math.round(rect.width));
  const height = Math.max(1,Math.round(rect.height));
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  context.setTransform(ratio,0,0,ratio,0,0);
  return {context,width,height};
}
function drawDonut() {
  const {context:ctx,width:w,height:h} = canvasContext("donut");
  const line = Math.max(9,Math.round(w * .098));
  const radius = Math.max(1,Math.min(w,h) / 2 - line / 2 - 2);
  ctx.lineWidth = line;
  const circle = Math.PI * 2;
  const total = shares.reduce((sum,item) => sum + item.value,0);
  function arc(start,end,color) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.arc(w/2,h/2,radius,start,end);
    ctx.stroke();
  }
  let angle = -Math.PI / 2;
  arc(0,circle,"#e2e6d9");
  shares.forEach((item,index) => {
    const next = angle + circle * item.value / total;
    const gap = shares.length > 1 ? Math.min(.022,(next - angle) * .15) : 0;
    arc(angle + gap,next - gap,colors[index]);
    angle = next;
  });
}
function drawTrend() {
  byId("tooltip").hidden = true;
  const {context:ctx,width:w,height:h} = canvasContext("trend-chart");
  const left = 42, right = 5, top = 8, bottom = h - 25;
  const extent = Math.max(1,w - left - right);
  const maximum = buckets.reduce((max,item) => Math.max(max,item.input + item.output),0);
  const rawStep = Math.max(maximum,1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const factor = [1,2,2.5,5,10].find(value => value * magnitude >= rawStep);
  const step = Math.max(1,factor * magnitude), ceiling = step * 4;
  const xy = value => bottom - value / ceiling * (bottom - top);
  ctx.lineWidth = 1;
  ctx.font = '10px Consolas, monospace';
  ctx.fillStyle = "#b2c0af";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const y = xy(step * i);
    ctx.fillText(compact.format(step*i),left-7,y+3);
    ctx.strokeStyle = "#465348";
    ctx.setLineDash([2,4]);
    ctx.beginPath();ctx.moveTo(left,y+.5);ctx.lineTo(w-right,y+.5);ctx.stroke();
  }
  const spacing = extent / Math.max(1,buckets.length);
  const barWidth = Math.min(36,Math.max(.6, spacing * .68));
  const slots = Math.max(2,Math.floor(extent/64));
  const indices = new Set();
  const labelCount = Math.min(slots,buckets.length);
  for (let i = 0; i < labelCount; i++) indices.add(Math.round(i * (buckets.length - 1) / Math.max(1,labelCount - 1)));
  for (const [index,item] of buckets.entries()) {
    const center = left + (index + .5) * spacing;
    const middle = xy(item.input), upper = xy(item.input + item.output);
    ctx.fillStyle = "#ff9b67";
    ctx.fillRect(center-barWidth/2,middle,barWidth,bottom-middle);
    ctx.fillStyle = "#c7d99d";
    ctx.fillRect(center-barWidth/2,upper,barWidth,middle-upper);
    if (indices.has(index)) {
      const label = item.key.length === 10 ? item.key.slice(5).replace("-","/") : item.key;
      ctx.fillStyle = "#b2c0af"; ctx.textAlign = "center";
      const half = ctx.measureText(label).width/2;
      ctx.fillText(label,Math.min(w-half-1,Math.max(half+1,center)),h-6);
    }
  }
  byId("trend-empty").hidden = maximum > 0;
  chartLayout = {left,extent,spacing};
}
function showPoint(event) {
  if (!chartLayout || !buckets.length || !byId("trend-empty").hidden) return;
  const rect = byId("trend-chart").getBoundingClientRect();
  const x = event.clientX - rect.left;
  const tip = byId("tooltip");
  const index = Math.floor((x - chartLayout.left) / chartLayout.spacing);
  if (index < 0 || index >= buckets.length) {tip.hidden = true;return;}
  const item = buckets[index];
  tip.textContent = [item.key,"输入  " + number.format(item.input),"输出  " + number.format(item.output)].join("\n");
  tip.hidden = false;
  tip.style.left = Math.max(0,Math.min(rect.width - tip.offsetWidth,x+10)) + "px";
  tip.style.top = Math.max(0,Math.min(rect.height - tip.offsetHeight,event.clientY - rect.top - tip.offsetHeight - 4)) + "px";
}
function render() {
  if (!snapshot) return;
  const today = shanghaiDate(isPublicSnapshot ? new Date(snapshot.updated_at) : new Date());
  const source = byId("source-filter").value, model = byId("model-filter").value;
  const modelEvents = snapshot.events.filter(e => !model || e.model === model);
  const eligible = modelEvents.filter(e => !source || e.source === source);
  const end = days === "all" ? eligible.reduce((max,e) => e.date > max ? e.date : max, eligible[0]?.date || today) : today;
  const start = days === "all" ? eligible.reduce((min,e) => e.date < min ? e.date : min,end) : shiftDate(end,1-Number(days));
  const events = eligible.filter(e => e.date >= start && e.date <= end);
  renderSources(days === "all" ? modelEvents : modelEvents.filter(e => e.date >= start && e.date <= end));
  byId("hermes-date-note").hidden = !events.some(e => e.source === "Hermes" && e.total > 0);
  const totals = blankTotals(), models = new Map();
  for (const event of events) {
    accumulate(totals,event);
    if (!models.has(event.model)) models.set(event.model,blankTotals());
    accumulate(models.get(event.model),event);
  }
  for (const key of ["total","input","output"]) setMetric(key+"-value",totals[key]);
  setMetric("cache-value",totals.cache_read);
  byId("total-sub").textContent = new Set(events.filter(event => event.total > 0).map(event => event.date)).size + " 个活跃日";
  byId("input-sub").textContent = "含 " + compact.format(totals.cache_write) + " 缓存写入";
  byId("output-sub").textContent = "含 " + compact.format(totals.reasoning) + " 已记录推理 Token";
  byId("cache-sub").textContent = totals.input ? "占输入的 " + percentage(totals.cache_read,totals.input) : "已计入输入";
  byId("trend-range").textContent = spanLabel(start,end);
  buckets = buildBuckets(events,start,end);
  renderTrendRows();
  renderModels([...models].sort((a,b) => b[1].total-a[1].total || a[0].localeCompare(b[0])),totals.total);
  drawTrend();drawDonut();
}
async function refresh() {
  if (loading) return;
  loading = true;
  byId("refresh").disabled = true;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(),120000);
  try {
    const response = await fetch(document.documentElement.dataset.usageUrl,{cache:"no-store",signal:controller.signal});
    if (!response.ok) throw new Error("usage");
    const data = await response.json();
    if (!Array.isArray(data.events) || !Array.isArray(data.sources)) throw new Error("format");
    snapshot = {...data,events:data.events.map(normalise).filter(Boolean)};
    options("source-filter",[...snapshot.sources.map(s => s.name),...snapshot.events.map(e => e.source)],"全部来源");
    populateModels();render();
    byId("notice").hidden = true;
    byId("live-dot").className = isPublicSnapshot ? "dot pending" : "dot";
    byId("live-text").textContent = isPublicSnapshot ? "公开快照" : "本地监控中";
    const updated = new Date(data.updated_at);
    const clock = {timeZone:"Asia/Shanghai", hour12:false};
    byId("updated").textContent = Number.isNaN(updated.valueOf()) ? "" : (isPublicSnapshot
      ? "采集于 " + updated.toLocaleString("zh-CN",clock)
      : "更新于 " + updated.toLocaleTimeString("zh-CN",clock));
    byId("updated").title = Number.isNaN(updated.valueOf()) ? "" : updated.toLocaleString("zh-CN",clock) + " UTC+8";
  } catch {
    const notice = byId("notice");
    notice.textContent = snapshot ? "暂时无法刷新，当前显示上次读取的用量。" : isPublicSnapshot
      ? "用量快照读取失败，请稍后刷新。" : "无法读取本地用量。请确认监控服务已启动，然后点击刷新。";
    notice.hidden = false;
    byId("live-dot").className = "dot error";
    byId("live-text").textContent = isPublicSnapshot ? "快照读取失败" : "连接中断";
  } finally {
    clearTimeout(timer);loading = false;byId("refresh").disabled = false;
  }
}
for (const button of document.querySelectorAll("[data-days]")) {
  button.addEventListener("click",() => {
    days = button.dataset.days;
    for (const choice of document.querySelectorAll("[data-days]")) choice.setAttribute("aria-pressed",String(choice === button));
    render();
  });
}
byId("source-filter").addEventListener("change",() => {if (snapshot) {populateModels();render();}});
byId("model-filter").addEventListener("change",render);
byId("refresh").addEventListener("click",refresh);
byId("trend-chart").addEventListener("pointermove",showPoint);
byId("trend-chart").addEventListener("pointerleave",() => {byId("tooltip").hidden = true;});
const resizeCharts = new ResizeObserver(() => {if (snapshot) {drawTrend();drawDonut();}});
resizeCharts.observe(byId("trend-wrap"));resizeCharts.observe(byId("donut").parentElement);
const navLinks = [...document.querySelectorAll(".nav-link")];
function updateNav() {
  const active = navLinks.find(link => link.hash === location.hash) || navLinks[0];
  for (const link of navLinks) {
    link.classList.toggle("current",link === active);
    if (link === active) link.setAttribute("aria-current","location");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange",updateNav);
document.addEventListener("visibilitychange",() => {if (!document.hidden) refresh();});
setInterval(() => {if (!document.hidden) refresh();},60000);
updateNav();refresh();
