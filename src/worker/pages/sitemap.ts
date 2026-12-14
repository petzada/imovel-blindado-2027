import { Hono } from "hono";
import type { AppBindings } from "../middleware/require-auth";
import { GEO_ARTICLE_SLUGS } from "./llms-txt";

const LASTMOD = "2026-12-14";

interface SitemapEntry {
  path: string;
  changefreq: "weekly" | "monthly";
  priority: string;
}

const SITEMAP_ENTRIES: SitemapEntry[] = [
  { path: "/", changefreq: "weekly", priority: "1.0" },
  { path: "/saas", changefreq: "weekly", priority: "0.9" },
  { path: "/quiz", changefreq: "weekly", priority: "0.8" },
  ...GEO_ARTICLE_SLUGS.map((slug) => ({
    path: slug,
    changefreq: "monthly" as const,
    priority: "0.9",
  })),
  { path: "/llms.txt", changefreq: "monthly", priority: "0.5" },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function renderSitemapXml(origin: string): string {
  const base = origin.replace(/\/$/, "");
  const urls = SITEMAP_ENTRIES.map(
    (entry) =>
      `  <url>\n    <loc>${escapeXml(`${base}${entry.path}`)}</loc>\n    <lastmod>${LASTMOD}</lastmod>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`,
  ).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function createSitemapRoutes() {
  const routes = new Hono<AppBindings>();

  routes.get("/sitemap.xml", (c) => {
    const origin = new URL(c.req.url).origin;
    const xml = renderSitemapXml(origin);
    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  });

  return routes;
}
