import { BUY, SELL, Queues, createEngine } from "./engine.js";

const LEVELS = 12;
const SESSION = 50_000;
const WARM_UP = 400;
const MAX_BLOCKS = 28;
const MAX_VALUE = 1_000_000;

const $ = (id) => document.getElementById(id);
const integer = new Intl.NumberFormat("en");
const picked = (name) => document.querySelector(`input[name="${name}"]:checked`).value;

let engine;
let queues = new Queues();
let mine = new Map();
let tape = [];
let prices = [];
let playing = false;
let pending = 0;
let lastFrame = 0;

function record(report) {
  const before = report.trades.map(([, maker]) => mine.get(maker));
  queues.apply(report);
  report.trades.forEach(([taker, maker, price, quantity], index) => {
    tape.unshift({ taker, maker, price, quantity, side: report.side });
    prices.push(price);
    const order = before[index];
    if (order) {
      order.filled += quantity;
      say(`Your order #${maker} traded ${quantity} at ${price}.`);
      if (order.filled === order.quantity) mine.delete(maker);
    }
  });
  tape.length = Math.min(tape.length, 9);
  if (prices.length > 240) prices = prices.slice(-240);
}

function say(text) {
  $("answer").textContent = text;
}

function ladder(side, levels) {
  const rows = document.createDocumentFragment();
  const largest = Math.max(1, ...levels.map(([, total]) => total));
  const ordered = side === SELL ? [...levels].reverse() : levels;
  for (let i = ordered.length; side === SELL && i < LEVELS; i += 1) rows.append(emptyRow());
  for (const [price, total] of ordered) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "level";
    row.dataset.price = price;
    row.title = `Copy ${price} to your order`;
    const queue = document.createElement("span");
    queue.className = "queue";
    queue.style.width = `${Math.max(2, (total / largest) * 100)}%`;
    const orders = queues.at(side, price);
    for (const order of orders.slice(0, MAX_BLOCKS)) {
      const block = document.createElement("i");
      block.style.flexGrow = order.quantity;
      if (mine.has(order.id)) block.className = "own";
      queue.append(block);
    }
    const rest = orders.slice(MAX_BLOCKS).reduce((sum, order) => sum + order.quantity, 0);
    if (rest) {
      const block = document.createElement("i");
      block.className = "rest";
      block.style.flexGrow = rest;
      queue.append(block);
    }
    const track = document.createElement("span");
    track.className = "track";
    track.append(queue);
    row.append(cell("price", price), cell("total", integer.format(total)), track);
    rows.append(row);
  }
  for (let i = ordered.length; side === BUY && i < LEVELS; i += 1) rows.append(emptyRow());
  return rows;
}

function cell(name, text) {
  const span = document.createElement("span");
  span.className = name;
  span.textContent = text;
  return span;
}

function emptyRow() {
  const row = document.createElement("div");
  row.className = "level empty";
  return row;
}

function drawPrices() {
  const canvas = $("chart");
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = 120;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);
  context.font = "11px ui-monospace, Consolas, monospace";
  context.fillStyle = "#9aabbc";
  if (prices.length < 2) {
    context.fillText("No trades yet", 0, 20);
    return;
  }
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const range = Math.max(1, high - low);
  const right = width - 48;
  const x = (index) => (index / (prices.length - 1)) * right;
  const y = (price) => 10 + ((high - price) / range) * (height - 20);
  context.strokeStyle = "#7db4ff";
  context.lineWidth = 1.3;
  context.beginPath();
  prices.forEach((price, index) => {
    if (index) {
      context.lineTo(x(index), y(prices[index - 1]));
      context.lineTo(x(index), y(price));
    } else {
      context.moveTo(0, y(price));
    }
  });
  context.stroke();
  context.fillText(String(high), right + 8, 14);
  if (high !== low) context.fillText(String(low), right + 8, height - 6);
}

function drawMine() {
  const items = document.createDocumentFragment();
  for (const [id, order] of mine) {
    const ahead = queues.ahead(id);
    const item = document.createElement("li");
    const text = document.createElement("span");
    const place = ahead === 0 ? "first in the queue" : `${ahead} ahead`;
    text.textContent = `#${id} ${order.side === BUY ? "buy" : "sell"} ${order.quantity - order.filled} at ${order.price}, ${place}`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost-button";
    button.dataset.cancel = id;
    button.textContent = "Cancel";
    button.setAttribute("aria-label", `Cancel order ${id}`);
    item.append(text, button);
    items.append(item);
  }
  // Keep the focused button alive while the flow redraws the list.
  const focused = document.activeElement?.dataset?.cancel;
  $("mine").replaceChildren(items);
  if (focused) $("mine").querySelector(`[data-cancel="${focused}"]`)?.focus();
}

function render() {
  const state = engine.state(LEVELS);
  const focused = document.activeElement?.dataset?.price;
  $("asks").replaceChildren(ladder(SELL, state.asks));
  $("bids").replaceChildren(ladder(BUY, state.bids));
  if (focused) document.querySelector(`.level[data-price="${focused}"]`)?.focus();
  const bid = state.bids[0]?.[0];
  const ask = state.asks[0]?.[0];
  $("spread").textContent =
    bid !== undefined && ask !== undefined
      ? `Spread ${ask - bid} ${ask - bid === 1 ? "tick" : "ticks"}`
      : "One side is empty";
  $("book-size").textContent =
    `${integer.format(state.orders)} orders, ${state.bidLevels + state.askLevels} prices, event ${integer.format(state.step)}`;
  const rows = document.createDocumentFragment();
  for (const trade of tape) {
    const row = document.createElement("tr");
    row.className = trade.side === BUY ? "up" : "down";
    for (const [value, id] of [[trade.price], [trade.quantity], [`#${trade.taker}`, trade.taker], [`#${trade.maker}`, trade.maker]]) {
      const data = document.createElement("td");
      data.textContent = value;
      if (id !== undefined && mine.has(id)) data.className = "own-id";
      row.append(data);
    }
    rows.append(row);
  }
  $("tape").replaceChildren(rows);
  drawPrices();
  drawMine();
}

function advance(count) {
  for (let i = 0; i < count; i += 1) {
    const report = engine.step();
    if (!report) {
      setPlaying(false);
      say("The generated session is over. Reset to start again.");
      return;
    }
    record(report);
  }
}

function frame(now) {
  if (!playing) return;
  pending += (Math.min(now - lastFrame, 250) / 1000) * Number($("speed").value);
  lastFrame = now;
  const count = Math.floor(pending);
  if (count > 0) {
    pending -= count;
    advance(count);
    render();
  }
  requestAnimationFrame(frame);
}

function setPlaying(value) {
  if (value === playing) return;
  playing = value;
  $("play").textContent = playing ? "Pause the flow" : "Start the flow";
  if (playing) {
    pending = 0;
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }
}

function reset() {
  const seed = Number($("seed").value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 999_999) {
    say("The seed must be a whole number from 0 to 999,999.");
    return;
  }
  engine.reset(seed, SESSION);
  queues = new Queues();
  mine = new Map();
  tape = [];
  prices = [];
  advance(WARM_UP);
  say("Prices are integer ticks. Click a price in the book to copy it.");
  render();
}

function whole(id, name) {
  const value = Number($(id).value);
  if (!Number.isInteger(value) || value < 1 || value > MAX_VALUE) {
    throw new Error(`${name} must be a whole number from 1 to ${integer.format(MAX_VALUE)}.`);
  }
  return value;
}

function send(event) {
  event.preventDefault();
  const side = Number(picked("side"));
  const market = picked("type") === "market";
  let quantity;
  let price = 0;
  try {
    quantity = whole("quantity", "The quantity");
    if (!market) price = whole("price", "The price");
  } catch (error) {
    say(error.message);
    return;
  }
  const report = market ? engine.market(side, quantity) : engine.limit(side, price, quantity);
  const filled = report.trades.reduce((sum, trade) => sum + trade[3], 0);
  if (!market && filled < quantity) mine.set(report.id, { side, price, quantity, filled });
  record(report);

  const parts = [];
  if (filled) {
    const makers = report.trades.length;
    const average = report.trades.reduce((sum, trade) => sum + trade[2] * trade[3], 0) / filled;
    const at = Number.isInteger(average) ? average : average.toFixed(2);
    parts.push(`Order #${report.id} traded ${filled} of ${quantity} at ${makers > 1 ? "an average of " : ""}${at}, against ${makers} ${makers === 1 ? "order" : "orders"}.`);
  }
  if (filled < quantity) {
    const left = quantity - filled;
    if (market) {
      parts.push(`${filled ? "" : `Order #${report.id}: `}${left} left unfilled because the other side is empty.`);
    } else {
      const ahead = queues.ahead(report.id);
      parts.push(`${filled ? `The other ${left} wait` : `Order #${report.id} waits`} at ${price}, ${ahead === 0 ? "first in the queue" : `with ${ahead} ${ahead === 1 ? "order" : "orders"} ahead`}.`);
    }
  }
  say(parts.join(" "));
  render();
}

function benchmark() {
  const button = $("bench");
  button.disabled = true;
  $("bars").textContent = "Running";
  const worker = new Worker("./worker.js", { type: "module" });
  const finish = () => {
    worker.terminate();
    button.disabled = false;
  };
  worker.onmessage = ({ data }) => {
    finish();
    if (data.error) {
      $("bars").textContent = data.error;
      return;
    }
    const slowest = Math.max(...data.results.map((result) => result.ns));
    const names = { map: "Book", array: "ArrayBook", pool: "PoolBook" };
    const rows = document.createDocumentFragment();
    for (const { name, ns } of data.results) {
      const row = document.createElement("div");
      row.className = "bar-row";
      const track = document.createElement("span");
      track.className = "bar";
      const fill = document.createElement("i");
      fill.style.width = `${(ns / slowest) * 100}%`;
      track.append(fill);
      row.append(cell("bar-name", names[name]), track, cell("bar-value", `${ns.toFixed(0)} ns/event`));
      rows.append(row);
    }
    $("bars").replaceChildren(rows);
  };
  worker.onerror = (event) => {
    finish();
    $("bars").textContent = event.message || "The benchmark could not start.";
  };
  worker.postMessage({ events: 200_000 });
}

for (const id of ["asks", "bids"]) {
  // pointerdown, because the row can be redrawn before the click arrives.
  $(id).addEventListener("pointerdown", (event) => {
    const price = event.target.closest("[data-price]")?.dataset.price;
    if (price) $("price").value = price;
  });
  $(id).addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") $("price").value = event.target.dataset.price;
  });
}
$("mine").addEventListener("pointerdown", (event) => cancelFrom(event.target));
$("mine").addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") cancelFrom(event.target);
});
function cancelFrom(target) {
  const id = Number(target.dataset.cancel);
  if (!id || !mine.has(id)) return;
  const report = engine.cancel(id);
  mine.delete(id);
  record(report);
  say(`Order #${id} cancelled.`);
  render();
}
for (const input of document.querySelectorAll('input[name="type"]')) {
  input.addEventListener("change", () => {
    $("price").disabled = picked("type") === "market";
  });
}
$("form").addEventListener("submit", send);
$("play").addEventListener("click", () => setPlaying(!playing));
$("step").addEventListener("click", () => {
  setPlaying(false);
  advance(1);
  render();
});
$("reset").addEventListener("click", reset);
$("bench").addEventListener("click", benchmark);
window.addEventListener("resize", drawPrices);

try {
  engine = await createEngine();
  reset();
  for (const id of ["play", "step", "reset", "send"]) $(id).disabled = false;
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
} catch (error) {
  $("spread").textContent = `The engine could not start: ${error.message}`;
}
