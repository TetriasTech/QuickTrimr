// Local-only marketplace data. No customer data or real payment credentials.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';

import { requestSnapshot } from '../../packages/domain/src/index.ts';
import {
  barberServicePhotoBucket,
  barberServicePhotoPath,
} from '../../packages/shared/src/index.ts';

import { sqlValue } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { assertLocalProject, root } from './local.mjs';
import { launchCategories, seedId } from './seed-data.mjs';

const workdir = resolve(root, '.quicktrimr-demo');
const project = 'quicktrimr_demo';
const port = 60321;
const apiUrl = `http://127.0.0.1:${port}`;
const metroPort = 8097;
const domain = 'demo.quicktrimr.invalid';
const barberCount = 100;
const clientCount = 5;
const liveHours = 8;
const hourMs = 3_600_000;
const dayMs = hourMs * 24;

const areas = [
  ['Sydney', '2000', 151.208, -33.868],
  ['Surry Hills', '2010', 151.212, -33.885],
  ['Newtown', '2042', 151.178, -33.898],
  ['Bondi', '2026', 151.262, -33.894],
  ['Marrickville', '2204', 151.153, -33.913],
  ['Balmain', '2041', 151.179, -33.857],
  ['Chatswood', '2067', 151.18, -33.795],
  ['Coogee', '2034', 151.257, -33.92],
  ['Hurstville', '2220', 151.102, -33.966],
  ['Parramatta', '2150', 151.004, -33.815],
].map(([name, postcode, lng, lat], index) => ({
  name,
  postcode,
  lng,
  lat,
  id: `sal:2021:demo-${index + 1}`,
}));

const firstNames = [
  'Alex',
  'Jordan',
  'Mateo',
  'Sam',
  'Arlo',
  'Remy',
  'Kai',
  'Francesca',
  'Charlie',
  'Jun',
  'Riley',
  'Morgan',
  'River',
  'Jess',
  'Jamie',
  'Blake',
  'Noa',
  'Remi',
  'Adrian',
  'Avery',
  'Robin',
  'Lou',
  'Casey',
  'Jules',
  'Elliot',
];
const surnames = [
  'Bennett',
  'Park',
  'Silva',
  'Wong',
  'Rahman',
  'Reyes',
  'Murphy',
  'Nguyen',
  'Haddad',
  'Foster',
  'Chen',
  'Wright',
  'Singh',
  'Diaz',
  'Clarke',
  'Tran',
  'Wilson',
  'Rossi',
  'Reid',
  'Patel',
  'Hughes',
  'Brooks',
  'Gray',
  'Ellis',
  'Kim',
  'Miller',
  'Nolan',
  'Martin',
  'Walsh',
];
const clientNames = [
  'Charlie Hughes',
  'Maya Chen',
  'Owen Reed',
  'Evie Walker',
  'Nico Ramos',
];
const bios = [
  'Clean fades, natural texture and a finish that holds its shape. I’ll talk through what works with your hair before I start.',
  'Classic scissor work with a relaxed approach. I make home appointments easy and leave the space tidy.',
  'Skin fades, textured crops and precise beard line-ups. Bring a reference photo or we can put a look together.',
  'Low-maintenance cuts for busy weeks. I’ll show you a simple way to style it before I leave.',
  'I love working with thick, curly and wavy hair. Good shape and a practical cut are always the priority.',
  'Detailed fades and tidy beard trims, with a focus on a comfortable appointment and clean finish.',
  'From a quick refresh to a big change, I work with your natural texture and take time on the details.',
  'Traditional barbering with soft, modern finishes. Happy to help find a cut that fits your routine.',
];
const reviewCopy = {
  5: [
    'Best fade I’ve had in ages. The whole appointment was easy and the finish was spot on.',
    'Exactly what I asked for. Really easy to chat to and the cut still looks good a week later.',
    'Arrived right on time and the cut was genuinely excellent. I’ll book again.',
    'A great cut without leaving home. Everything was clean and professional.',
    'The beard shape made a huge difference. Really happy with the result.',
    'Listened to what I wanted and checked the length before finishing. Loved it.',
    'Great attention to detail, especially around the neckline. Would definitely recommend.',
    'My hair is tricky to work with and the cut came out exactly how I pictured it.',
    'Friendly, efficient and really precise. Such a convenient way to get a haircut.',
    'A proper consultation first and a great finish. The appointment felt very relaxed.',
    'The fade blends beautifully. Really appreciated the tips for styling it at home.',
    'Very organised and brought everything needed. It was an excellent experience.',
  ],
  4.5: [
    'Really happy with the cut. Would go a touch shorter on the sides next time.',
    'Good cut and very friendly. I’d book again.',
    'A nice clean finish and a smooth appointment. The trim looks good.',
    'The cut was great and the at-home setup was straightforward.',
    'Really good with the details. The appointment ran a little longer than expected.',
    'Great texture on top. Took a while to find the right length, but it was worth it.',
    'Easy booking and a solid cut. Appreciated how tidy everything was afterward.',
  ],
  4: [
    'Happy with the cut overall. I’d give a clearer reference for the shape next time.',
    'Good service and a tidy finish. Would have liked a little more off the top.',
    'A solid trim. I’ll ask for a slightly different taper next time.',
    'Really friendly and professional. The end result was a little longer than I expected.',
  ],
};

const people = (role, count) =>
  Array.from({ length: count }, (_, index) => ({
    role,
    index,
    email: `${role}${index + 1}@${domain}`,
    name:
      role === 'client'
        ? clientNames[index]
        : `${firstNames[index % firstNames.length]} ${surnames[(index * 7 + Math.floor(index / firstNames.length)) % surnames.length]}`,
    portrait: resolve(workdir, 'portraits', `${role}-${index + 1}.jpg`),
  }));

const idFor = (name) => seedId(`demo/${name}`);
const hash = (data) => createHash('sha256').update(data).digest('hex');
const point = (lng, lat) => `SRID=4326;POINT(${lng} ${lat})`;
const photoPath = (user) =>
  user.role === 'client'
    ? `${user.id}/avatar.jpg`
    : `${user.id}/${user.photoId}.jpg`;
const areaPolygon = ({ lng, lat }) => {
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
  ];
  return `SRID=4326;MULTIPOLYGON(((${corners
    .map(
      ([x, y]) =>
        `${(lng + x * 0.005).toFixed(6)} ${(lat + y * 0.004).toFixed(6)}`,
    )
    .join(',')})))`;
};

function assertDemoProject() {
  const config = readFileSync(resolve(workdir, 'supabase/config.toml'), 'utf8');
  assert.match(config, /^project_id = "quicktrimr_demo"$/m);
  assert.match(config, /^port = 60321$/m);
}

function prepareProject() {
  mkdirSync(resolve(workdir, 'supabase'), { recursive: true });
  mkdirSync(resolve(workdir, 'packages'), { recursive: true });
  const config = readFileSync(resolve(root, 'supabase/config.toml'), 'utf8')
    .replace('project_id = "quicktrimr"', `project_id = "${project}"`)
    .replace(/\b5532([0-4])\b/g, '6032$1')
    .replace('inspector_port = 8084', 'inspector_port = 8096')
    .replace('[db.seed]\nenabled = true', '[db.seed]\nenabled = false');
  writeFileSync(resolve(workdir, 'supabase/config.toml'), config);
  assertDemoProject();
  const keep = (path) => {
    const name = basename(path);
    return (
      name !== 'node_modules' && name !== '.git' && !name.startsWith('.env')
    );
  };
  for (const path of [
    'supabase/migrations',
    'supabase/templates',
    'supabase/functions',
    'packages/shared',
    'packages/domain',
    'packages/validation',
  ])
    cpSync(resolve(root, path), resolve(workdir, path), {
      recursive: true,
      filter: keep,
    });
  const env = resolve(workdir, '.env.functions');
  if (!existsSync(env))
    writeFileSync(
      env,
      `DISCOVERY_CURSOR_KEY=${randomBytes(32).toString('base64url')}\n`,
      { mode: 0o600 },
    );
  console.log('Prepared the isolated demo project.');
}

function sql(statement) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      `supabase_db_${project}`,
      'psql',
      '-X',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-A',
      '-t',
      '-q',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    { input: statement, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  if (result.error || result.status !== 0)
    throw new Error(
      (result.stderr || 'Could not query the demo database.').trim(),
    );
  return result.stdout.trim();
}

function insert(table, row) {
  return `insert into ${table} (${Object.keys(row).join(', ')})
values (${Object.values(row).map(sqlValue).join(', ')}) on conflict do nothing;`;
}

function demoPassword() {
  const path = resolve(workdir, '.env.demo-login');
  if (!existsSync(path))
    writeFileSync(path, `Trim${randomBytes(3).toString('hex')}\n`, {
      mode: 0o600,
    });
  return readFileSync(path, 'utf8').trim();
}

async function extractSheet(name, grid, count, writePhoto) {
  const fromAdmin = createRequire(resolve(root, 'apps/admin/package.json'));
  const sharp = createRequire(fromAdmin.resolve('next/package.json'))('sharp');
  const source = resolve(workdir, 'sheets', `${name}.png`);
  const { width, height } = await sharp(source).metadata();
  assert.ok(width >= 900 && height >= 900, 'Photo sheet is too small.');
  for (let i = 0; i < count; i++) {
    const column = i % grid,
      row = Math.floor(i / grid);
    const left = Math.floor((column * width) / grid) + 2;
    const top = Math.floor((row * height) / grid) + 2;
    const jpeg = await sharp(source)
      .extract({
        left,
        top,
        width: Math.floor(((column + 1) * width) / grid) - left - 2,
        height: Math.floor(((row + 1) * height) / grid) - top - 2,
      })
      .resize(256, 256, { fit: 'cover' })
      .jpeg({ quality: 91 })
      .toBuffer();
    writePhoto(i, jpeg);
  }
}

async function preparePortraits() {
  const groups = [
    ...['a', 'b', 'c', 'd'].map((part, index) => ({
      name: `barbers-${part}`,
      grid: 5,
      count: 25,
      offset: 25 * index,
      role: 'barber',
    })),
    { name: 'clients', grid: 3, count: 5, offset: 0, role: 'client' },
  ];
  mkdirSync(resolve(workdir, 'portraits'), { recursive: true });
  for (const { name, grid, count, offset, role } of groups) {
    await extractSheet(name, grid, count, (i, jpeg) =>
      writeFileSync(
        resolve(workdir, 'portraits', `${role}-${offset + i + 1}.jpg`),
        jpeg,
      ),
    );
  }
  console.log('Prepared 100 barber portraits and 5 client portraits.');
}

function createApi(status) {
  return async (
    path,
    { token = status.SERVICE_ROLE_KEY, body, headers, method = 'POST' } = {},
  ) => {
    const url = new URL(path, apiUrl);
    assert.equal(url.origin, apiUrl);
    const response = await fetch(url, {
      method,
      headers: {
        apikey: status.ANON_KEY,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...headers,
      },
      body: Buffer.isBuffer(body)
        ? body
        : body === undefined
          ? undefined
          : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok)
      throw new Error(
        `Demo API ${method} ${url.pathname} returned ${response.status}.`,
      );
    return response;
  };
}

async function batched(items, action) {
  const result = [];
  for (let i = 0; i < items.length; i += 8)
    result.push(...(await Promise.all(items.slice(i, i + 8).map(action))));
  return result;
}

const demoServices = `
  from public.barber_services s
  join public.service_categories c on c.id = s.service_category_id
  join auth.users u on u.id = s.barber_id
  where split_part(u.email, '@', 2) = ${sqlValue(domain)}
    and split_part(u.email, '@', 1) ~ '^barber[0-9]+$'
    and s.archived_at is null and c.archived_at is null
`;
const hasServicePhoto = `exists (
  select 1 from storage.objects o
  where o.bucket_id = ${sqlValue(barberServicePhotoBucket)}
    and o.name = s.barber_id::text || '/' || s.id::text || '.jpg'
)`;

async function readServiceLooks() {
  const byCategory = new Map(launchCategories.map(({ slug }) => [slug, []]));
  for (const name of ['service-looks-a', 'service-looks-b']) {
    await extractSheet(name, 5, 25, (i, jpeg) =>
      byCategory.get(launchCategories[Math.floor(i / 5)].slug).push(jpeg),
    );
  }
  return byCategory;
}

async function seedServicePhotos() {
  const api = createApi(localStatus({ workdir, port }));
  const rows = JSON.parse(
    sql(`select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'barberId', s.barber_id, 'slug', c.slug,
    'number', substring(u.email from '^barber([0-9]+)@')::integer
  )), '[]') ${demoServices}
    and not ${hasServicePhoto};`),
  );
  if (!rows.length) {
    console.log('Every active demo service already has a photo.');
    return;
  }
  const byCategory = await readServiceLooks();
  await batched(rows, async ({ id, barberId, slug, number }) => {
    // The sheets show the launch services. Use a haircut photo for a demo-only custom category.
    const variants = byCategory.get(slug) ?? byCategory.get('haircut');
    const image = variants[(number - 1) % variants.length];
    const path = barberServicePhotoPath(barberId, id);
    await api(`/storage/v1/object/${barberServicePhotoBucket}/${path}`, {
      body: image,
      headers: { 'content-type': 'image/jpeg', 'x-upsert': 'false' },
    });
  });
  console.log(`Uploaded photos for ${rows.length} demo services.`);
}

async function seedProfileMedia() {
  const api = createApi(localStatus({ workdir, port }));
  const looks = await readServiceLooks();
  const barbers = JSON.parse(
    sql(`select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id, 'number', substring(u.email from '^barber([0-9]+)@')::integer
  )), '[]') from auth.users u
  where split_part(u.email, '@', 2) = ${sqlValue(domain)}
    and split_part(u.email, '@', 1) ~ '^barber[0-9]+$'
    and not exists (
      select from storage.objects where bucket_id = 'barber-gallery'
        and split_part(name, '/', 1) = u.id::text
    );`),
  );
  await batched(barbers, async ({ id, number }) => {
    for (const [index, variants] of [...looks.values()].entries()) {
      const photo = variants[(number + index) % variants.length];
      const hash = createHash('sha256').update(photo).digest('hex');
      await api(`/storage/v1/object/barber-gallery/${id}/${hash}.jpg`, {
        body: photo,
        headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' },
      });
    }
  });
  const reviews = JSON.parse(
    sql(`select coalesce(jsonb_agg(jsonb_build_object(
    'id', ranked.id, 'author', ranked.author, 'clientNumber', ranked.client_number,
    'slug', ranked.slug, 'rank', ranked.position
  )), '[]') from (
    select r.id, private.review_display_name(b.client_id) as author,
      substring(u.email from '^client([0-9]+)@')::integer as client_number, c.slug,
      row_number() over (partition by r.barber_id order by r.created_at desc, r.id desc) as position
    from public.reviews r join public.bookings b on b.id = r.booking_id
    join public.booking_requests br on br.id = b.request_id
    join public.service_categories c on c.id = br.service_category_id
    join auth.users u on u.id = b.client_id
    join auth.users barber on barber.id = r.barber_id
    where split_part(u.email, '@', 2) = ${sqlValue(domain)}
      and split_part(u.email, '@', 1) ~ '^client[0-9]+$'
      and split_part(barber.email, '@', 2) = ${sqlValue(domain)}
      and split_part(barber.email, '@', 1) ~ '^barber[0-9]+$'
  ) ranked where not exists (select from private.review_media m where m.review_id = ranked.id);`),
  );
  const rows = await batched(
    reviews,
    async ({ id, author, clientNumber, slug, rank }) => {
      // Fictional reviewers illustrate both anonymous and opted-in reviews.
      const avatarId = rank % 3 ? idFor(`review-avatar/${id}`) : null;
      const photoId = rank === 1 ? idFor(`review-photo/${id}`) : null;
      if (avatarId)
        await api(`/storage/v1/object/review-media/${avatarId}.jpg`, {
          body: readFileSync(
            resolve(workdir, 'portraits', `client-${clientNumber}.jpg`),
          ),
          headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' },
        });
      if (photoId) {
        const variants = looks.get(slug) ?? looks.get('haircut');
        await api(`/storage/v1/object/review-media/${photoId}.jpg`, {
          body: variants[Number.parseInt(id.slice(0, 4), 16) % variants.length],
          headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' },
        });
      }
      return `(${sqlValue(id)}::uuid, ${sqlValue(avatarId ? author : null)},
      ${sqlValue(avatarId)}::uuid, ${photoId ? `array[${sqlValue(photoId)}::uuid]` : "'{}'::uuid[]"})`;
    },
  );
  if (rows.length)
    sql(`insert into private.review_media (review_id, display_name, avatar_id, photo_ids)
    values ${rows.join(',')} on conflict (review_id) do nothing;`);
  console.log(
    `Seeded galleries for ${barbers.length} demo barbers and media for ${reviews.length} demo reviews.`,
  );
}

function demoAddresses(clients) {
  return clients.map((client) => {
    const area = areas[client.index];
    return {
      id: idFor(`address/${client.index + 1}`),
      client_id: client.id,
      location: point(area.lng, area.lat),
      directory_id: `demo-address-${client.index + 1}`,
      label: 'Home',
      line1: `${14 + client.index * 3} Sample Lane`,
      suburb: area.name,
      state: 'NSW',
      postcode: area.postcode,
      unit: '',
      access_notes: '',
    };
  });
}

function fixtures(barbers, clients) {
  const now = Date.now();
  const iso = (at) => new Date(at).toISOString();
  const addresses = demoAddresses(clients);
  const statements = ['begin;'];
  const add = (table, row) => statements.push(insert(table, row));
  const config = JSON.parse(
    sql(`select jsonb_object_agg(key,value) from private.platform_config
    where key in ('commission_pct','cancel_refund_pct','inconvenience_pct',
      'late_cancel_window_hours','available_request_expiry_minutes','scheduled_request_expiry_hours');`),
  );
  const policy = {
    commissionPct: config.commission_pct,
    refundPct: config.cancel_refund_pct,
    inconveniencePct: config.inconvenience_pct,
    lateCancellationHours: config.late_cancel_window_hours,
    availableExpiryMinutes: config.available_request_expiry_minutes,
    scheduledExpiryHours: config.scheduled_request_expiry_hours,
  };

  for (const user of [...barbers, ...clients])
    add('public.profiles', {
      id: user.id,
      role: user.role,
      verification_status: user.role === 'barber' ? 'verified' : 'not_started',
      onboarding_completed_at: iso(now),
    });

  for (const [i, address] of addresses.entries()) {
    add('public.client_profiles', {
      id: clients[i].id,
      display_name: clients[i].name,
      mobile: `+6149157000${i}`,
      avatar_path: photoPath(clients[i]),
    });
    add('private.address_directory', {
      id: address.directory_id,
      line1: address.line1,
      line1_long: address.line1,
      suburb: address.suburb,
      state: address.state,
      postcode: address.postcode,
      unit: '',
      location: address.location,
    });
    add('public.client_addresses', address);
  }

  for (const area of areas)
    add('public.public_areas', {
      id: area.id,
      code: area.id,
      label: area.name,
      vintage: 2021,
      source_url: 'https://example.invalid/quicktrimr-demo',
      attribution: 'Fictional QuickTrimr demo geography around Sydney suburbs',
      archive_sha256: hash(area.id),
      boundary: areaPolygon(area),
    });

  for (const category of launchCategories)
    add('public.service_categories', {
      id: seedId(`category/${category.slug}`),
      slug: category.slug,
      display_name: category.name,
      display_order: category.order,
      min_price_cents: category.min,
      max_price_cents: category.max,
      description: '',
    });

  function booking({
    barber,
    client,
    category,
    price,
    key,
    status,
    scheduledAt,
    requestedAt,
    completionReason = 'Local demo fixture',
  }) {
    const address = addresses[client.index];
    const requestId = idFor(`request/${key}`);
    const bookingId = idFor(`booking/${key}`);
    const type = 'scheduled';
    const snapshot = requestSnapshot(price, type, requestedAt, policy);
    const split = {
      service_price_cents: snapshot.servicePriceCents,
      commission_pct_snapshot: snapshot.commissionPct,
      gross_cents: snapshot.grossCents,
      commission_cents: snapshot.commissionCents,
      barber_net_cents: snapshot.barberNetCents,
    };
    const declined = status === 'declined';
    add('public.booking_requests', {
      id: requestId,
      client_id: client.id,
      barber_id: barber.id,
      booking_type: type,
      status: declined ? 'declined' : 'accepted',
      service_category_id: seedId(`category/${category.slug}`),
      barber_service_id: idFor(`service/${barber.index + 1}/${category.slug}`),
      scheduled_for: iso(scheduledAt),
      expires_at: snapshot.expiresAt,
      created_at: iso(requestedAt),
      updated_at: iso(requestedAt + hourMs / 2),
    });
    add('private.booking_request_snapshots', {
      request_id: requestId,
      ...split,
      cancellation_refund_pct: snapshot.cancellationRefundPct,
      cancellation_inconvenience_pct: snapshot.cancellationInconveniencePct,
      late_cancel_window_hours: snapshot.lateCancellationHours,
      client_address_id: address.id,
      address_snapshot: {
        label: address.label,
        line1: address.line1,
        suburb: address.suburb,
        state: address.state,
        postcode: address.postcode,
        unit: '',
        accessNotes: '',
      },
      address_location: address.location,
      client_snapshot: {
        displayName: client.name,
        mobile: `+6149157000${client.index}`,
      },
      barber_snapshot: { displayName: barber.name },
      service_snapshot: { displayName: category.name },
      created_at: iso(requestedAt),
    });
    if (declined) return null;
    add('public.bookings', {
      id: bookingId,
      request_id: requestId,
      client_id: client.id,
      barber_id: barber.id,
      booking_type: type,
      status,
      ...split,
      created_at: iso(requestedAt + hourMs / 2),
      updated_at: iso(
        status === 'completed' ? scheduledAt + hourMs : now - hourMs / 12,
      ),
    });
    const events =
      status === 'completed'
        ? [['completed', scheduledAt + hourMs, null]]
        : [
            ['accepted_pending_payment', requestedAt + hourMs / 2, null],
            [
              'paid_confirmed',
              requestedAt + hourMs / 2 + 3000,
              'accepted_pending_payment',
            ],
            ...(status === 'on_the_way'
              ? [['on_the_way', now - hourMs / 12, 'paid_confirmed']]
              : []),
          ];
    for (const [to, timestamp, from] of events)
      add('public.booking_status_history', {
        id: idFor(`history/${key}/${to}`),
        booking_id: bookingId,
        from_status: from,
        to_status: to,
        reason: to === 'completed' ? completionReason : 'Local demo fixture',
        created_at: iso(timestamp),
        updated_at: iso(timestamp),
      });
    return bookingId;
  }

  for (const barber of barbers) {
    const number = barber.index + 1;
    const area = areas[barber.index % areas.length];
    const loc = point(
      (area.lng + ((barber.index % 9) - 4) * 0.0007).toFixed(6),
      (area.lat + ((barber.index % 7) - 3) * 0.0006).toFixed(6),
    );
    add('public.barber_profiles', {
      id: barber.id,
      display_name: barber.name,
      photo_id: barber.photoId,
      bio: bios[barber.index % bios.length],
      years_experience: 2 + ((barber.index * 7) % 19),
      service_area: loc,
      service_radius_km: 10 + (barber.index % 8) * 2,
      public_area_id: area.id,
    });
    add('private.stripe_connect_accounts', {
      barber_id: barber.id,
      platform_account_id: 'acct_QuickTrimrDemo',
      stripe_account_id: `acct_QuickTrimrDemoBarber${number}`,
      account_status: 'verified',
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      ever_verified: true,
    });
    if (barber.index % 3 === 0)
      add('public.available_now_sessions', {
        id: idFor(`session/${number}`),
        barber_id: barber.id,
        location: loc,
        status: 'active',
        location_source: 'manual',
        radius_km: 15,
        public_area_id: area.id,
        available_until: iso(now + liveHours * hourMs),
      });

    const prices = [4000, 5000, 2400, 5900, 6500].map(
      (base, i) => base + (((barber.index * 7 + i) % 11) - 3) * 200,
    );
    const services = launchCategories.filter(
      (_, i) => i === 0 || (barber.index + i) % 4 !== 0,
    );
    for (const category of services)
      add('public.barber_services', {
        id: idFor(`service/${number}/${category.slug}`),
        barber_id: barber.id,
        service_category_id: seedId(`category/${category.slug}`),
        price_cents: prices[category.order - 1],
      });

    const reviewCount = 2 + ((barber.index * 7) % 5);
    for (let i = 0; i < reviewCount; i++) {
      const client = clients[(barber.index + i) % clients.length];
      const category = services[(barber.index + i) % services.length];
      const key = `barber-${number}/review-${i + 1}`;
      const scheduledAt =
        now - (2 + ((barber.index * 11 + i * 17) % 200)) * dayMs - i * hourMs;
      const bookingId = booking({
        barber,
        client,
        category,
        key,
        status: 'completed',
        price: prices[category.order - 1],
        requestedAt: scheduledAt - 2 * dayMs,
        scheduledAt,
      });
      const band = (barber.index * 9 + i * 7) % 19;
      const rating = band > 5 ? 5 : band > 1 ? 4.5 : 4;
      // sqlValue quotes decimal fixtures to avoid ambiguous JS rounding in money fixtures.
      add('public.reviews', {
        id: idFor(`review/${key}`),
        booking_id: bookingId,
        barber_id: barber.id,
        rating: String(rating),
        text: reviewCopy[rating][
          (barber.index * 5 + i * 3) % reviewCopy[rating].length
        ],
        visible: true,
        created_at: iso(scheduledAt + 3 * hourMs),
        updated_at: iso(scheduledAt + 3 * hourMs),
      });
    }
  }
  // A few recent events make Notifications useful on the primary demo login.
  for (const [i, status] of [
    'declined',
    'paid_confirmed',
    'on_the_way',
  ].entries()) {
    booking({
      barber: barbers[i * 3],
      client: clients[0],
      category: launchCategories[0],
      price: 4000 + (((i * 3 * 7) % 11) - 3) * 200,
      key: `demo-update-${i}`,
      status,
      scheduledAt: now + (i === 2 ? 0.75 : 24 + i) * hourMs,
      requestedAt: now - (5 - i) * hourMs,
    });
  }
  for (const client of [clients[0], clients.at(-1)]) {
    booking({
      barber: barbers[0],
      client,
      category: launchCategories[0],
      price: 3400,
      key: `demo-review-ready-${client.index + 1}`,
      status: 'completed',
      scheduledAt: now - dayMs,
      requestedAt: now - 2 * dayMs,
      completionReason: 'RULE-COMPLETE-06',
    });
  }
  statements.push(
    `select private.refresh_barber_review_rating(p.id)
    from public.barber_profiles p join auth.users u using(id)
    where u.email like ${sqlValue(`%@${domain}`)};`,
    'commit;',
  );
  return statements.join('\n');
}

async function seed() {
  const status = localStatus({ workdir, port });
  const api = createApi(status);
  const password = demoPassword();
  const known = new Map(
    JSON.parse(
      sql(`select coalesce(jsonb_agg(jsonb_build_array(email,id)), '[]')
    from auth.users where email like ${sqlValue(`%@${domain}`)};`),
    ),
  );
  const all = [
    ...people('barber', barberCount),
    ...people('client', clientCount),
  ];
  for (const user of all) {
    assert.ok(existsSync(user.portrait), 'Run the portraits command first.');
    user.photoId = hash(readFileSync(user.portrait));
  }
  const users = await batched(all, async (user) => {
    const id =
      known.get(user.email) ??
      (
        await (
          await api('/auth/v1/admin/users', {
            body: { email: user.email, password, email_confirm: true },
          })
        ).json()
      ).id;
    assert.match(id, /^[0-9a-f-]{36}$/);
    return { ...user, id };
  });
  const barbers = users.filter(({ role }) => role === 'barber');
  const clients = users.filter(({ role }) => role === 'client');
  sql(fixtures(barbers, clients));
  console.log(
    'Seeded profiles, local services, availability, sample bookings and reviews.',
  );
  await batched(users, async (user) => {
    const client = user.role === 'client';
    const token = client
      ? (
          await (
            await api('/auth/v1/token?grant_type=password', {
              token: status.ANON_KEY,
              body: { email: user.email, password },
            })
          ).json()
        ).access_token
      : status.SERVICE_ROLE_KEY;
    const bucket = client ? 'client-avatars' : 'barber-avatars';
    await api(`/storage/v1/object/${bucket}/${photoPath(user)}`, {
      token,
      body: readFileSync(user.portrait),
      headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' },
    });
  });
  console.log('Uploaded 105 private profile photos.');
  await seedServicePhotos();
  await seedProfileMedia();
}

async function verify() {
  const status = localStatus({ workdir, port });
  const api = createApi(status);
  const login = async (email) =>
    (
      await (
        await api('/auth/v1/token?grant_type=password', {
          token: status.ANON_KEY,
          body: { email, password: demoPassword() },
        })
      ).json()
    ).access_token;
  const token = await login(`client1@${domain}`);
  const barberToken = await login(`barber1@${domain}`);
  const counts = JSON.parse(
    sql(`select jsonb_build_object(
    'barbers',(select count(*) from public.barber_profiles),
    'clients',(select count(*) from public.client_profiles),
    'barberPhotos',(select count(*) from storage.objects where bucket_id='barber-avatars'),
    'clientPhotos',(select count(*) from storage.objects where bucket_id='client-avatars'),
    'reviewedBarbers',(select count(*) from private.barber_review_ratings),
    'reviews',(select count(*) from public.reviews where visible),
    'liveBarbers',(select count(*) from public.available_now_sessions where status='active' and available_until>now())
  );`),
  );
  assert.ok(counts.barbers >= barberCount);
  assert.ok(counts.clients >= clientCount);
  assert.ok(counts.barberPhotos >= barberCount);
  assert.ok(counts.clientPhotos >= clientCount);
  assert.ok(counts.reviewedBarbers >= barberCount);
  assert.ok(counts.reviews >= 300);
  assert.ok(counts.liveBarbers >= 20);
  const missingServicePhotos = Number(
    sql(`select count(*) ${demoServices} and not ${hasServicePhoto};`),
  );
  assert.equal(
    missingServicePhotos,
    0,
    'Every active demo service needs a photo.',
  );
  for (const [role, sessionToken] of [
    ['client', token],
    ['barber', barberToken],
  ]) {
    const profile = await (
      await api('/functions/v1/create-or-sync-profile', {
        token: sessionToken,
        body: { role },
      })
    ).json();
    assert.equal(profile.role, role);
    assert.equal(profile.onboardingComplete, true);
  }
  const browse = async (body) =>
    (
      await api('/functions/v1/search-available-now-barbers/browse', {
        token,
        body,
      })
    ).json();
  const home = await browse({});
  assert.equal(home.address.suburb, 'Sydney');
  assert.ok(home.topRated.length >= 10 && home.nearby.length >= 10);
  assert.ok(
    home.topRated.every((item) => item.photoUrl && item.ratingCount > 0),
  );
  const available = await browse({ bookingType: 'available_now' });
  assert.ok(
    available.nearby.length >= 10 &&
      available.nearby.every((item) => item.availableUntil),
  );
  const scheduled = await browse({ bookingType: 'scheduled' });
  assert.ok(
    scheduled.nearby.length >= 10 &&
      scheduled.nearby.every((item) => item.availableUntil === null),
  );
  const photo = await api(home.topRated[0].photoUrl, { token, method: 'GET' });
  assert.match(photo.headers.get('content-type'), /^image\/jpeg/);
  const { profile } = await (
    await api('/functions/v1/get-public-barber-profile', {
      token,
      body: { barberId: home.topRated[0].barberId },
    })
  ).json();
  assert.ok(profile.services.length >= 3 && profile.ratingCount >= 2);
  assert.ok(profile.services.every((service) => service.photoUrl));
  const servicePhoto = await api(profile.services[0].photoUrl, {
    token,
    method: 'GET',
  });
  assert.match(servicePhoto.headers.get('content-type'), /^image\/jpeg/);
  const barberId = profile.barberId;
  const gallery = await (
    await api('/functions/v1/get-public-barber-profile/gallery', {
      token,
      body: { barberId },
    })
  ).json();
  assert.ok(gallery.photos.length > 0);
  const reviews = await (
    await api('/functions/v1/get-public-barber-profile/reviews', {
      token,
      body: { barberId },
    })
  ).json();
  const pictured = reviews.items.find(
    (review) => review.author?.photoUrl && review.photos?.length,
  );
  assert.ok(
    pictured?.text && pictured.rating > 0,
    'Seed a named review with a portrait and a work photo.',
  );
  for (const url of [
    gallery.photos[0].url,
    pictured.author.photoUrl,
    pictured.photos[0],
  ]) {
    assert.match(
      (await api(url, { token, method: 'GET' })).headers.get('content-type'),
      /^image\/jpeg/,
    );
  }
  const client = await (
    await api('/auth/v1/user', { token, method: 'GET' })
  ).json();
  const clientPhoto = await (
    await api(
      `/storage/v1/object/sign/client-avatars/${client.id}/avatar.jpg`,
      {
        token,
        body: { expiresIn: 60 },
      },
    )
  ).json();
  const avatar = await api('/storage/v1' + clientPhoto.signedURL, {
    token,
    method: 'GET',
  });
  assert.match(avatar.headers.get('content-type'), /^image\/jpeg/);
  const notification = await (
    await api('/rest/v1/rpc/list_client_booking_updates', {
      token,
      body: { p_cursor: null },
    })
  ).json();
  assert.ok(notification.items.some(({ status }) => status === 'declined'));
  assert.ok(notification.items.some(({ status }) => status === 'on_the_way'));
  console.log(
    JSON.stringify(
      {
        ...counts,
        clientAndBarberLogin: 'PASS',
        discover: 'PASS',
        profilePhotosAndReviews: 'PASS',
        notifications: 'PASS',
      },
      null,
      2,
    ),
  );
}

function refresh() {
  sql(`update public.available_now_sessions s
    set status='active', available_until=statement_timestamp()+interval '${liveHours} hours'
    from auth.users u
    where s.barber_id=u.id and u.email like ${sqlValue(`barber%@${domain}`)}
      and s.status in ('active','expired') and s.available_until < statement_timestamp()
      and not exists (select 1 from public.available_now_sessions newer where newer.barber_id=s.barber_id
        and newer.id <> s.id
        and (newer.status='active' or newer.created_at > s.created_at));`);
  console.log('Refreshed expired demo Available Now sessions.');
}

function localEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith('SUPABASE_') && !key.startsWith('EXPO_PUBLIC_'),
    ),
  );
}

function runChild(command, args, options) {
  const result = spawnSync(command, args, options);
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

function runLocalSupabase(args, stdout = 'ignore') {
  runChild(resolve(root, 'node_modules/.bin/supabase'), args, {
    cwd: root,
    env: localEnv(),
    stdio: ['ignore', stdout, 'inherit'],
  });
}

async function startMobile(demo, ios) {
  const status = demo ? localStatus({ workdir, port }) : localStatus();
  const previewPort = demo ? metroPort : 8089;
  const previewUrl = `http://127.0.0.1:${previewPort}`;
  if (ios) {
    const status = await fetch(`${previewUrl}/status`, {
      signal: AbortSignal.timeout(1000),
    })
      .then((response) => response.text())
      .catch(() => '');
    if (status.trim() === 'packager-status:running') {
      runChild(
        'xcrun',
        [
          'simctl',
          'openurl',
          'booted',
          `exp+quicktrimr://expo-development-client/?url=${encodeURIComponent(previewUrl)}`,
        ],
        { stdio: 'inherit' },
      );
      return;
    }
  }
  const env = localEnv();
  delete env.EXPO_NO_DOTENV;
  runChild(
    'pnpm',
    [
      'exec',
      'expo',
      'start',
      '--dev-client',
      '--port',
      String(previewPort),
      ...(ios ? ['--ios'] : []),
    ],
    {
      cwd: resolve(root, 'apps/mobile'),
      stdio: 'inherit',
      env: {
        ...env,
        EXPO_OFFLINE: '1',
        EXPO_NO_TELEMETRY: '1',
        EXPO_PACKAGER_PROXY_URL: previewUrl,
        EXPO_PUBLIC_SUPABASE_URL: status.API_URL,
        EXPO_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
        EXPO_PUBLIC_APP_ENV: demo ? 'demo' : 'development',
        ...(demo
          ? {
              EXPO_NO_DOTENV: '1',
              EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY: 'demo-unused',
              EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY: 'demo-unused',
            }
          : {}),
      },
    },
  );
}

const [action, flag, ...extra] = process.argv.slice(2);
const mobile = action === 'mobile' || action === 'mobile-dev';
assert.ok(
  extra.length === 0 &&
    (flag === undefined || (mobile && flag === '--ios')) &&
    [
      'prepare',
      'start',
      'serve',
      'mobile',
      'mobile-dev',
      'stop',
      'portraits',
      'seed',
      'service-photos',
      'profile-media',
      'verify',
      'refresh',
    ].includes(action),
  'Use node scripts/db/demo.mjs prepare|start|serve|mobile|mobile-dev|stop|portraits|seed|service-photos|profile-media|verify|refresh. Preview commands accept --ios.',
);
if (action === 'prepare') prepareProject();
if (action === 'mobile-dev') assertLocalProject();
else assertDemoProject();
if (action === 'start')
  runLocalSupabase([
    'start',
    '--yes',
    '--workdir',
    workdir,
    '-x',
    'studio,postgres-meta,imgproxy,edge-runtime,logflare,vector',
  ]);
if (action === 'serve')
  runLocalSupabase(
    [
      'functions',
      'serve',
      '--workdir',
      workdir,
      '--env-file',
      resolve(workdir, '.env.functions'),
    ],
    'inherit',
  );
if (mobile) await startMobile(action === 'mobile', flag === '--ios');
if (action === 'stop') runLocalSupabase(['stop', '--project-id', project]);
if (action === 'portraits') await preparePortraits();
if (action === 'seed') await seed();
if (action === 'service-photos') await seedServicePhotos();
if (action === 'profile-media') await seedProfileMedia();
if (action === 'verify') await verify();
if (action === 'refresh') refresh();
