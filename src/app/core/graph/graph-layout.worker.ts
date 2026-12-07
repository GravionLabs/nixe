/// <reference lib="webworker" />
import { createLayoutHost, type LayoutCommand } from "./graph-layout-core";

const host = createLayoutHost((message) => {
  postMessage(message, message.type === "tick" ? [message.positions.buffer] : []);
});

addEventListener("message", ({ data }: MessageEvent<LayoutCommand>) => host.handle(data));
