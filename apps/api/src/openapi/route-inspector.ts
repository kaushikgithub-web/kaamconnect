import { Express } from "express";

export interface MountedRouteInfo {
  method: string;
  expressPath: string;
  openApiPath: string;
}

function normalizeRegexMountPrefix(layerRegexp: RegExp & { fast_slash?: boolean }): string {
  if (layerRegexp.fast_slash) {
    return "";
  }
  const source = layerRegexp.source
    .replace("^\\/", "/")
    .replace("\\/?(?=\\/|$)", "")
    .replace(/\\\//g, "/");

  const cleaned = source.replace(/\$$/, "").replace(/\/+$/, "");
  return cleaned === "/" ? "" : cleaned;
}

function toOpenApiPath(expressPath: string): string {
  return expressPath.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectFromStack(stack: any[], prefix: string, out: MountedRouteInfo[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.keys(layer.route.methods || {})
        .filter((m) => layer.route.methods[m])
        .map((m) => m.toUpperCase());

      for (const routePath of routePaths) {
        const joined = `${prefix}${routePath === "/" && prefix ? "" : routePath}`.replace(/\/+/g, "/") || "/";
        for (const method of methods) {
          out.push({
            method,
            expressPath: joined,
            openApiPath: toOpenApiPath(joined),
          });
        }
      }
    } else if (layer.name === "router" && layer.handle?.stack) {
      const nestedPrefix = normalizeRegexMountPrefix(layer.regexp);
      const nextPrefix = `${prefix}${nestedPrefix}`.replace(/\/+/g, "/");
      collectFromStack(layer.handle.stack, nextPrefix, out);
    }
  }
}

/**
 * Extracts every live mounted HTTP (method, path) pair from an Express 4 application instance.
 */
export function extractExpressRoutes(app: Express): MountedRouteInfo[] {
  const routes: MountedRouteInfo[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rootStack = (app as any)?._router?.stack ?? [];
  collectFromStack(rootStack, "", routes);

  const deduped = new Map<string, MountedRouteInfo>();
  for (const r of routes) {
    deduped.set(`${r.method} ${r.openApiPath}`, r);
  }

  return [...deduped.values()].sort((a, b) =>
    a.openApiPath === b.openApiPath
      ? a.method.localeCompare(b.method)
      : a.openApiPath.localeCompare(b.openApiPath)
  );
}
