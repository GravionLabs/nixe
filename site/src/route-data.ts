// With `site` set, Starlight names every page by the address Astro builds it at (`download.html/`),
// which GitHub Pages does not serve. The canonical link and `og:url` take the published address.
import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { FOLDERS } from "./lib/folders";

export const onRequest = defineRouteMiddleware(({ locals, site, url }) => {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  let path = url.pathname.replace(/index\.html$|\.html$/, "");
  if (FOLDERS.some((folder) => path === `${base}${folder}`)) path += "/";
  const address = new URL(path, site).href;
  for (const { attrs } of locals.starlightRoute.head) {
    if (attrs?.["rel"] === "canonical") attrs["href"] = address;
    if (attrs?.["property"] === "og:url") attrs["content"] = address;
  }
});
