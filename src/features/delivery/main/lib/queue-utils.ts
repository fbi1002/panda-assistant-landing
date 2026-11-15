import type { Order } from "@/features/delivery/main/types";

export interface PendingQueueItem<TOrder extends Pick<Order, "id" | "status">> {
  id: string;
  index: number;
  order: TOrder;
}

export const buildPendingQueue = <TOrder extends Pick<Order, "id" | "status">>(
  orders: TOrder[],
  currentLegIndex: number
): {
  pendingQueue: Array<PendingQueueItem<TOrder>>;
  pendingIdToIndex: Map<string, number>;
} => {
  const pendingQueue: Array<PendingQueueItem<TOrder>> = [];
  const pendingIdToIndex = new Map<string, number>();

  orders.forEach((order, index) => {
    if (index <= currentLegIndex || order.status !== "pending") return;
    const item = { order, index, id: order.id };
    pendingQueue.push(item);
    pendingIdToIndex.set(item.id, item.index);
  });

  return { pendingQueue, pendingIdToIndex };
};

export const buildCompletedOrders = <TOrder extends Pick<Order, "status">>(orders: TOrder[]) =>
  orders.filter((order) => order.status === "completed");

export const countPendingOrders = <TOrder extends Pick<Order, "status">>(
  orders: TOrder[],
  currentLegIndex: number
) =>
  orders.reduce(
    (sum, order, index) => (index > currentLegIndex && order.status === "pending" ? sum + 1 : sum),
    0
  );

export const resolveQueueReorderIndices = (
  pendingIdToIndex: Map<string, number>,
  activeId: string,
  overId: string
) => {
  const fromIndex = pendingIdToIndex.get(activeId);
  const toIndex = pendingIdToIndex.get(overId);
  if (typeof fromIndex !== "number" || typeof toIndex !== "number") {
    return null;
  }

  return { fromIndex, toIndex };
};