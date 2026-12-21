// Cloudflare front door for the web app. The Next.js server runs unchanged in a container (../Dockerfile);
// this Worker starts it when needed and forwards every request to it.
import { DurableObject } from "cloudflare:workers";

const PORT = 3000;
const IDLE_MS = 30 * 60 * 1000; // the container sleeps after this long without traffic

export class WebContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // The timeout has to be set again if this object restarts while its container keeps running.
    if (ctx.container.running) ctx.blockConcurrencyWhile(() => ctx.container.setInactivityTimeout(IDLE_MS));
  }

  async fetch(request) {
    try {
      await this.ready();
    } catch (error) {
      console.error("container start failed", error);
      return new Response("The app is starting. Please try again in a few seconds.", { status: 503, headers: { "Retry-After": "5" } });
    }
    const url = new URL(request.url);
    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  // Requests that arrive while the container boots share one start.
  ready() {
    if (this.ctx.container.running && this.started) return this.started;
    this.started = this.start().catch(error => { this.started = null; throw error; });
    return this.started;
  }

  async start() {
    const container = this.ctx.container;
    if (!container.running) {
      // Every Worker variable and secret becomes an environment variable of the app.
      const env = Object.fromEntries(Object.entries(this.env).filter(([, value]) => typeof value === "string"));
      container.start({ image: container.images.base, instance: "basic", enableInternet: true, env: { ...env, TRUST_PROXY: "true" } });
    }
    await container.setInactivityTimeout(IDLE_MS);
    for (let attempt = 0; attempt < 150; attempt++) {
      try {
        await container.getTcpPort(PORT).fetch("http://container/favicon.ico");
        return;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
    throw new Error("the app did not answer within 30 seconds");
  }
}

// One instance, so in-memory state behaves as it does on a single server.
const app = env => env.WEB.getByName("web");

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const forwarded = new Request(request);
    // The app trusts these for rate limits and regional pricing, so never pass through what a visitor sent.
    const ip = request.headers.get("cf-connecting-ip") ?? "";
    forwarded.headers.set("x-forwarded-for", ip);
    forwarded.headers.set("x-real-ip", ip);
    forwarded.headers.set("x-forwarded-host", url.host);
    forwarded.headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
    forwarded.headers.delete("x-vercel-ip-country");
    return app(env).fetch(forwarded);
  },

  // Price alerts. Runs only if a cron trigger is enabled in wrangler.jsonc.
  async scheduled(_controller, env) {
    if (!env.MONITOR_WORKER_SECRET || !env.APP_ORIGIN) return;
    const response = await app(env).fetch(new Request(`${env.APP_ORIGIN}/api/internal/monitor-tick`, {
      method: "POST", headers: { "x-worker-secret": env.MONITOR_WORKER_SECRET },
    }));
    console.log("monitor tick", response.status);
  },
};
