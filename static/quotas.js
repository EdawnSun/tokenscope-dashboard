"use strict";
(() => {
  const list = document.getElementById("quota-list");
  const status = document.getElementById("quota-status");
  const isPublic = document.documentElement.hasAttribute("data-public-snapshot");
  const fmt = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 2});
  const dateFmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone:"Asia/Shanghai", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hour12:false
  });
  let groups = [];
  let activeRequest = null;
  let nextRead = null;
  let snapshotTime = 0;
  let disconnected = false;
  function node(tag, cls, value) {
    const el = document.createElement(tag);
    el.className = cls;
    if (value !== undefined) el.textContent = value;
    return el;
  }
  function timeLabel(value) {
    return value && Number.isFinite(Date.parse(value)) ? dateFmt.format(new Date(value)) : "";
  }
  function row(w, group) {
    const block = node("div","quota-window");
    const expired = w.status === "expired" || (w.reset_at && Date.parse(w.reset_at) <= Date.now());
    const stale = disconnected || group.status === "stale" || w.status === "stale";
    const title = node("div","quota-window-head");
    title.append(node("span","",w.label));
    let percent = w.remaining_percent;
    if (!Number.isFinite(percent)) percent = null;
    const amount = Number.isFinite(w.remaining)
      ? fmt.format(w.remaining) + (Number.isFinite(w.limit) ? " / " + fmt.format(w.limit) : "") + " " + w.unit
      : "";
    let value = percent !== null ? fmt.format(percent) + "%" : amount || "暂未提供";
    if (expired) value = "等待新窗口";
    title.append(node("strong","quota-value",value));
    block.append(title);
    if (percent !== null && !expired) {
      const meter = node("progress","quota-meter" + (stale ? " historical" : percent<=10 ? " low" : ""));
      meter.max = 100; meter.value = Math.max(0,Math.min(100,percent));
      meter.setAttribute("aria-label", w.label + "剩余 " + value);
      block.append(meter);
    }
    const notes = [];
    if (amount && percent !== null && !expired) notes.push("余 " + amount);
    const reset = timeLabel(w.reset_at);
    if (reset) notes.push(reset + (expired ? " 窗口结束" : " 重置"));
    if (notes.length) block.append(node("small","quota-meta",notes.join(" · ")));
    return block;
  }
  function render() {
    list.replaceChildren();
    for (const group of groups) {
      const card = node("article","quota-card");
      const windows = Array.isArray(group.windows) ? group.windows : [];
      const head = node("div","quota-head");
      head.append(node("h3","",group.label));
      const updated = timeLabel(group.updated_at);
      if (updated) head.append(node("small","quota-meta","采集于 " + updated));
      card.append(head);
      if (group.sources?.length) card.append(node("div","quota-sources",group.sources.join(" / ")));
      for (const w of windows) card.append(row(w,group));
      if (!windows.length) card.append(node("strong","quota-empty","暂未获取"));
      if (group.detail) card.append(node("div","quota-detail",group.detail));
      list.append(card);
    }
  }
  async function read(replace = false) {
    if (activeRequest) {
      if (!replace) return;
      activeRequest.abort();
    }
    clearTimeout(nextRead);
    const controller = new AbortController();
    activeRequest = controller;
    const timer = setTimeout(() => controller.abort(),45000);
    let delay = 60000;
    try {
      const url = new URL(document.documentElement.dataset.quotasUrl,document.baseURI);
      if (isPublic) url.searchParams.set("v", String(replace ? Date.now() : Math.floor(Date.now()/20000)));
      const response = await fetch(url,{signal:controller.signal,cache:"no-store"});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (activeRequest !== controller) return;
      if (!Array.isArray(result.groups)) throw Error();
      const stamp = Date.parse(result.updated_at);
      if (!isPublic || !snapshotTime || stamp >= snapshotTime) {
        groups = result.groups;
        snapshotTime = Number.isFinite(stamp) ? stamp : 0;
      }
      if (Number.isFinite(result.retry_after_seconds) && result.retry_after_seconds > 0) {
        delay = Math.min(delay, Math.max(1000, result.retry_after_seconds * 1000));
      }
      if (isPublic && groups.some(g => g.sources?.some(s => s === "Hermes" || s === "DeepSeek Harness" || s === "ZCode")
                                      && g.status !== "available")) delay = 20000;
      disconnected = false;
      status.textContent = groups.length ? (isPublic
        ? "额度为采集时的余额。窗口到期后，等待本机发布新读数。" : "") : "尚未发现可查询的套餐。";
      render();
    } catch {
      if (activeRequest !== controller) return;
      disconnected = true;
      delay = 10000;
      status.textContent = groups.length ? "连接中断，额度以卡片上的采集时间为准。正在重试。"
        : "暂时无法读取额度，正在重试。";
      render();
    } finally {
      clearTimeout(timer);
      if (activeRequest === controller) {
        activeRequest = null;
        status.hidden = !status.textContent;
        nextRead = setTimeout(() => { if (!document.hidden) read(); },delay);
      }
    }
  }
  document.getElementById("refresh").addEventListener("click", () => read(true));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) read(true); });
  window.addEventListener("online", () => { if (!document.hidden) read(true); });
  window.addEventListener("pageshow", event => { if (event.persisted) read(true); });
  read();
})();
