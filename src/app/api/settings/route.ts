import { fail, guard, json, readJson } from "@/lib/api";
import { config } from "@/lib/config";
import { envDefaults, OVERRIDABLE, readOverrides, settings, writeOverrides } from "@/lib/settings";
import { ensurePregen } from "@/lib/pregen";

/** Reads and writes the runtime overrides. */
export async function GET(): Promise<Response> {
  return guard(async () => {
    return json({
      keys: OVERRIDABLE,
      defaults: envDefaults(),
      overrides: readOverrides(),
      effective: settings(),
      /** Environment only, shown so the operator can see what is fixed. */
      fixed: {
        "app.name": config.app.name,
        "app.url": config.app.url,
        "db.path": config.db.path,
        "engine.flavor": config.engine.flavor,
        "engine.poolSize": config.engine.poolSize,
        "engine.hashMb": config.engine.hashMb,
        "engine.threads": config.engine.threads,
        "engine.timeoutMs": config.engine.timeoutMs,
        "assessment.startingElo": config.assessment.startingElo,
        "rating.floor": config.rating.floor,
        "rating.ceiling": config.rating.ceiling,
      },
    });
  });
}

export async function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const body = await readJson<{ overrides?: Record<string, string | null> }>(request);
    if (!body?.overrides) return fail("expected { overrides: { key: value } }");
    writeOverrides(body.overrides);
    // The filler reads its interval from the settings, so restart it.
    ensurePregen();
    return json({ ok: true, overrides: readOverrides(), effective: settings() });
  });
}
