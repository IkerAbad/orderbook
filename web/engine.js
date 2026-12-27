import createOrderbook from "./orderbook.mjs";

export const BUY = 0;
export const SELL = 1;

// Thin wrapper over web/bridge.cpp.
export async function createEngine() {
  const module = await createOrderbook();
  const call = (name, ...args) => {
    const text = module.ccall(name, "string", args.map(() => "number"), args);
    return text ? JSON.parse(text) : null;
  };
  return {
    reset: (seed, events) => call("session_reset", seed, events),
    limit: (side, price, quantity) => call("order_limit", side, price, quantity),
    market: (side, quantity) => call("order_market", side, quantity),
    cancel: (id) => call("order_cancel", id),
    step: () => call("flow_step"),
    state: (levels) => call("book_state", levels),
    csv: () => module.ccall("session_csv", "string", [], []),
  };
}

// The book only reports totals per price. This keeps the queue of orders at
// each price, rebuilt from the replies of the engine, so the page can draw it.
export class Queues {
  constructor() {
    this.orders = new Map();
    this.sides = [new Map(), new Map()];
  }

  apply(report) {
    let filled = 0;
    for (const [, maker, , quantity] of report.trades) {
      filled += quantity;
      const order = this.orders.get(maker);
      order.quantity -= quantity;
      if (order.quantity === 0) this.remove(maker);
    }
    if (report.op === "L" && report.quantity > filled) {
      const { id, side, price } = report;
      const order = { id, side, price, quantity: report.quantity - filled };
      this.orders.set(id, order);
      const levels = this.sides[side];
      if (!levels.has(price)) levels.set(price, new Map());
      levels.get(price).set(id, order);
    } else if (report.op === "C" && report.ok) {
      this.remove(report.id);
    }
    return filled;
  }

  remove(id) {
    const { side, price } = this.orders.get(id);
    this.orders.delete(id);
    const levels = this.sides[side];
    const queue = levels.get(price);
    queue.delete(id);
    if (queue.size === 0) levels.delete(price);
  }

  at(side, price) {
    return [...(this.sides[side].get(price)?.values() ?? [])];
  }

  // How many orders trade before this one at its price.
  ahead(id) {
    const order = this.orders.get(id);
    return this.at(order.side, order.price).findIndex((other) => other.id === id);
  }
}
