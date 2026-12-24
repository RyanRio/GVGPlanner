// Lets Node run the site's and BattlePlanner's TypeScript as it is (Node strips the types itself; 23.6 or newer). Both write imports for a
// bundler: BattlePlanner's sources name each other as ".js", the site's without an ending. For worker threads only: it changes how the
// whole thread loads modules.
import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** `battlePlanner`: a BattlePlanner checkout, for the site's "@battleplanner-src" imports. */
export function loadTypeScript(battlePlanner) {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith("@battleplanner-src/")) return next(pathToFileURL(join(battlePlanner, "src", specifier.slice("@battleplanner-src/".length))).href, context);
      // The site's database module is loaded along but never used here; the bot's own copy of the library does.
      if (specifier === "@supabase/supabase-js") return next(specifier, { ...context, parentURL: import.meta.url });
      try {
        return next(specifier, context);
      } catch (error) {
        if (!/^\.\.?\//.test(specifier) || /\.(ts|mjs|json)$/.test(specifier)) throw error;
        return next(`${specifier.replace(/\.js$/, "")}.ts`, context);
      }
    },
  });
}
