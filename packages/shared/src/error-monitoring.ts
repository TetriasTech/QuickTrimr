const environments = ['development', 'staging', 'production'] as const;
const safeExceptionTypes = [
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'AggregateError',
] as const;

const hostedSentryDsn =
  /^https:\/\/[a-f\d]{32}@(sentry\.io|o\d+\.ingest(?:\.(?:us|de))?\.sentry\.io)\/\d+\/?$/i;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const revision = /^[a-f\d]{40}$/i;
const eventId = /^[a-f\d]{32}$/i;

export function monitoringIdentity(id: string | null | undefined) {
  return id && uuid.test(id) ? { id } : null;
}

export function monitoringBuild(
  app: 'mobile' | 'admin',
  dsn: string,
  environment: string,
  buildRevision: string,
) {
  const deployment = environments.find(
    (candidate) => candidate === environment,
  );
  if (
    !deployment ||
    !hostedSentryDsn.test(dsn) ||
    !revision.test(buildRevision)
  )
    return undefined;
  return {
    dsn,
    environment: deployment,
    release: `quicktrimr-${app}@${buildRevision.toLowerCase()}`,
  };
}

function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function entries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function positiveInteger(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

// Hermes release builds can report this name even when no debug ID was attached.
function nativeBundle(path: string) {
  const mobile =
    /(?:^|\/)(index\.(?:android|ios)\.bundle|main\.jsbundle)$/.exec(path);
  return mobile ? `app:///${mobile[1]}` : undefined;
}

type BuildTags = Pick<
  NonNullable<ReturnType<typeof monitoringBuild>>,
  'environment' | 'release'
>;

export function scrubMonitoringError(raw: unknown, tags: BuildTags) {
  const event = fields(raw);
  const exceptions = entries(fields(event.exception).values);
  if (!exceptions.length) return null;

  // Sentry matches a frame's abs_path to code_file, then looks up the map by
  // debug ID. Replace both paths so no raw URL, route param or local path leaves.
  const debugIds = new Map<string, string>();
  for (const image of entries(fields(event.debug_meta).images)) {
    const input = fields(image);
    if (
      input.type === 'sourcemap' &&
      typeof input.code_file === 'string' &&
      typeof input.debug_id === 'string' &&
      uuid.test(input.debug_id)
    ) {
      debugIds.set(input.code_file, input.debug_id.toLowerCase());
    }
  }
  const images = new Map<
    string,
    { type: 'sourcemap'; code_file: string; debug_id: string }
  >();

  const values = exceptions.map((exception) => {
    const data = fields(exception);
    const type =
      safeExceptionTypes.find((candidate) => candidate === data.type) ??
      'Error';
    const frames = entries(fields(data.stacktrace).frames).flatMap((frame) => {
      const input = fields(frame);
      const paths = [input.abs_path, input.filename].filter(
        (value): value is string => typeof value === 'string',
      );
      const debugId = paths.map((path) => debugIds.get(path)).find(Boolean);
      const filename = debugId
        ? `app:///bundle-${debugId}.js`
        : paths.map(nativeBundle).find(Boolean);
      if (!filename) return [];
      if (debugId) {
        images.set(filename, {
          type: 'sourcemap',
          code_file: filename,
          debug_id: debugId,
        });
      }
      const lineno = positiveInteger(input.lineno);
      const colno = positiveInteger(input.colno);
      return [
        {
          filename,
          abs_path: filename,
          ...(lineno === undefined ? {} : { lineno }),
          ...(colno === undefined ? {} : { colno }),
          in_app: true,
        },
      ];
    });
    // A fixed description groups unclassified errors without sending arbitrary text.
    return {
      type,
      value: 'QuickTrimr application error',
      ...(frames.length ? { stacktrace: { frames } } : {}),
    };
  });

  const id = fields(event.user).id;
  const user = typeof id === 'string' ? monitoringIdentity(id) : null;
  return {
    type: undefined,
    environment: tags.environment,
    release: tags.release,
    platform: 'javascript',
    ...(typeof event.event_id === 'string' && eventId.test(event.event_id)
      ? { event_id: event.event_id }
      : {}),
    ...(typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)
      ? { timestamp: event.timestamp }
      : {}),
    ...(user ? { user } : {}),
    exception: { values },
    ...(images.size ? { debug_meta: { images: [...images.values()] } } : {}),
  };
}
