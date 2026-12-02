// 출장 일정을 밖에 내주는 통로의 시험 — Node 에 들어 있는 시험 틀로 돈다.
//
//   node --test tools/auth.test.js tools/sso.test.js tools/header.test.js tools/header-ui.test.js tools/notify.test.js tools/portal.test.js tools/trips-api.test.js
//
// 🔴 시험 파일을 더하면 **이 줄에도 적어라.** 이 저장소에는 시험 목록을 들고
//    있는 설정 파일이 없어서(의존성 0개 · package.json 없음) 여기 적힌 명령이
//    곧 등록이다 — 빠뜨리면 그 시험은 조용히 안 돈다.
//
// ── 🔴 여기서 가장 위험한 자리는 「토큰이 없으면 어떻게 되는가」다 ─────────
// 이 통로가 내주는 줄에는 **거래처(customer)가 반드시 들어 있다**(server.js 의
// tripError 가 필수로 막는다). 그래서 설정을 빠뜨린 서버가 통로를 열어 두면
// 그것은 「인증이 좀 허술하다」가 아니라 **거래처 목록이 통째로 나가는 것**이다.
// 그 사고는 아무 증상이 없어서 아무도 모른다 — 아래에 그 경우만 여섯 가지로
// 따로 묻는다.
//
// ── 🔵 서버를 띄우지 않는다 ───────────────────────────────────────────────
// 판정이 전부 tools/trips-api.js 의 순수 함수에 있어서(그 파일 머리말) 여기서는
// `{ status, headers, body }` 를 그대로 받아 본다. 🔴 그래서 **data/trips.json 을
// 읽지도 쓰지도 않는다** — 줄은 아래 가짜 배열뿐이다.
//
// 🔴 거래처·사람 이름은 전부 가짜다. 이 저장소는 공개다.

const test = require('node:test');
const assert = require('node:assert');

const {
  tripsFeed, tripsBetween, feedRow, checkToken, safeEqual,
  TRIPS_FEED_PATH, TRIP_FIELDS, TRIP_FEED_FIELDS,
} = require('./trips-api');
const { createPortalGateway } = require('./portal');

/* ================= 가짜 자료 ================= */

// 🔴 값은 전부 가짜다. 거래처 이름은 실제로 없는 글자로 지었다.
const TOKEN = 'a'.repeat(48);          // 길이만 운영과 같은 모양(16진수 48자)으로 둔다
const OTHER_TOKEN = 'b'.repeat(48);    // 같은 길이, 다른 값 — 길이로만 가르지 않는지
const quiet = () => {};

/** 하루짜리 납품 한 줄(RF·MB·CABLE). 안 쓰는 칸은 server.js 와 똑같이 빈 글자다. */
function delivery(date, customer, extra = {}) {
  return {
    id: 'T' + date.replace(/-/g, ''),
    type: 'RF', date, customer,
    site: '가상1공장', product: '모형기', lot: 'L-0001', serial: 'S-0001',
    spec: '', length: '', qty: '1', deliverer: '홍길동', memo: '시험용 줄',
    endDate: '', place: '', purpose: '',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

/** 여러 날에 걸친 기타 출장 한 줄(OVERSEAS). endDate 가 차 있는 유일한 갈래다. */
function overseas(date, endDate, extra = {}) {
  return delivery(date, '라마바전자', {
    id: 'T' + date.replace(/-/g, '') + 'X',
    type: 'OVERSEAS', endDate,
    product: '', lot: '', serial: '', qty: '',
    place: '가상국 가상시', purpose: '시험 입회',
    ...extra,
  });
}

const ROWS = [
  delivery('2026-03-01', '가나다상사'),                 // 기간보다 앞 — 안 나와야 한다
  delivery('2026-03-10', '사아자기계'),                 // 기간 안
  delivery('2026-03-20', '차카타공업'),                 // 기간 안
  overseas('2026-02-25', '2026-03-10'),                 // 앞에서 걸쳐 들어온다 — 나와야 한다
  overseas('2026-03-28', '2026-04-03'),                 // 뒤로 걸쳐 나간다 — 나와야 한다
  // 🔴 여러 날짜리인데 기간이 **시작하기 전에 끝난다** — 안 나와야 한다. 시작일만
  //    보고 거르면(endDate 를 안 보면) 위의 「걸쳐 들어오는 건」과 구별되지 않는다.
  overseas('2026-02-20', '2026-03-07', { id: 'T20260220X' }),
  delivery('2026-04-15', '파하가산업'),                 // 기간보다 뒤 — 안 나와야 한다
];

const FROM = '2026-03-08';
const TO = '2026-03-31';

const ok = (over = {}) => tripsFeed({
  method: 'GET', authorization: 'Bearer ' + TOKEN,
  from: FROM, to: TO, trips: ROWS, token: TOKEN, log: quiet, ...over,
});

/* ================= ① 자격 — 없으면 거절 ================= */

test('🔴 자격 없이 부르면 401 이고, 기존 /api/integration/* 과 **같은 꼴**이다', async () => {
  // 손으로 적은 기대값이 아니라 **포털 창구가 실제로 돌려주는 거절**과 맞댄다.
  // 한쪽만 모양이 바뀌면(머리말이 빠지거나 본문이 달라지면) 여기서 걸린다.
  const portal = createPortalGateway({
    config: { enabled: true, issuer: 'http://portal.example.test', clientId: 'rf-issue-db', jwksUrl: 'http://portal.example.test/jwks' },
    jwks: { resolve: () => null },
    log: quiet,
  });
  const theirs = await portal.notifications({ authorization: undefined });
  assert.equal(theirs.status, 401, '본보기로 삼을 포털 거절이 401 이 아니다 — 시험이 재는 대상을 잃었다');

  const mine = tripsFeed({ method: 'GET', trips: ROWS, token: TOKEN, log: quiet });
  assert.deepEqual(mine, theirs);

  // 위 deepEqual 이 무엇을 보장하는지 눈으로도 적어 둔다.
  assert.equal(mine.status, 401);
  assert.equal(mine.headers['www-authenticate'], 'Bearer');
  assert.equal(mine.headers['cache-control'], 'no-store');
  assert.deepEqual(mine.body, { error: 'invalid_token' });
});

test('🔴 거절 본문은 **왜** 거절했는지 알려 주지 않는다 — 없을 때와 틀릴 때가 같다', () => {
  const none = tripsFeed({ method: 'GET', trips: ROWS, token: TOKEN, log: quiet });
  const wrong = tripsFeed({ method: 'GET', authorization: 'Bearer ' + OTHER_TOKEN, trips: ROWS, token: TOKEN, log: quiet });
  assert.deepEqual(wrong, none);
  // 길이가 같고 값만 다른 토큰이다 — 길이로만 가르고 있었다면 여기서 통과해 버린다.
  assert.equal(OTHER_TOKEN.length, TOKEN.length);
});

test('🔴 모양이 틀린 머리말은 전부 거절한다', () => {
  for (const authorization of [
    TOKEN,                      // Bearer 가 없다
    'Basic ' + TOKEN,           // 다른 방식
    'Bearer',                   // 값이 없다
    'Bearer ',
    'Bearer ' + TOKEN + ' x',   // 뒤에 덧붙었다
    'Bearer ' + TOKEN.slice(0, 47),
    'Bearer ' + TOKEN + 'a',
    '',
  ]) {
    const r = tripsFeed({ method: 'GET', authorization, trips: ROWS, token: TOKEN, log: quiet });
    assert.equal(r.status, 401, '이 머리말이 통과했다: ' + JSON.stringify(authorization));
    assert.ok(!r.body.trips);
  }
});

test('🔴 자격을 **쿼리로** 실어 보내도 안 통한다 — 머리말로만 받는다', () => {
  // 쿼리는 서버 접근 기록과 브라우저 히스토리에 그대로 남는다. 실수로라도
  // 그 길이 열려 있으면 값이 로그에 쌓이고, 쌓인 뒤에는 다시 발급하는 수밖에 없다.
  const r = tripsFeed({ method: 'GET', from: TOKEN, to: TOKEN, trips: ROWS, token: TOKEN, log: quiet });
  assert.equal(r.status, 401);
});

test('자격이 맞으면 200 이다', () => {
  const r = ok();
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.ok(Array.isArray(r.body.trips));
});

/* ================= 🔴🔴 토큰이 설정 안 됐으면 **닫힌다**(503) ================= */

test('🔴🔴 토큰이 설정되지 않았으면 통로가 닫힌 것이다 — 503 이고 한 줄도 안 나간다', () => {
  // 🔴 비어 있다고 열어 두면 환경변수를 빠뜨린 서버가 **조용히 전부 내주는 문**이
  //    된다. 이 집은 거래처가 필수 칸이라 그것이 곧 거래처 목록 유출이다.
  for (const token of [undefined, null, '', '   ', '\t', '\n', 0, false]) {
    const r = tripsFeed({ method: 'GET', authorization: 'Bearer ' + TOKEN, trips: ROWS, token, log: quiet });
    assert.equal(r.status, 503, '이 설정값에서 통로가 안 닫혔다: ' + JSON.stringify(token));
    assert.deepEqual(r.body, { error: 'not_configured' });
    // 🔴 가장 중요한 줄 — 줄이 한 개라도 새어 나가면 여기서 걸린다.
    assert.ok(!r.body.trips, '닫힌 통로가 줄을 내보냈다');
    assert.ok(!JSON.stringify(r.body).includes('가나다상사'), '닫힌 통로의 답에 거래처가 들어 있다');
  }
});

test('🔴 토큰이 설정 안 됐으면 **아무 자격을 들고 와도** 열리지 않는다', () => {
  // 「설정이 비었으니 아무 값이나 맞는 것으로 친다」가 되어 있으면 여기서 걸린다.
  for (const authorization of [undefined, 'Bearer ', 'Bearer ' + TOKEN, 'Bearer undefined', 'Bearer null']) {
    const r = tripsFeed({ method: 'GET', authorization, trips: ROWS, token: '', log: quiet });
    assert.equal(r.status, 503);
  }
});

test('🔴 닫힌 통로는 **쓰기도** 안 받는다', () => {
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const r = tripsFeed({ method, authorization: 'Bearer ' + TOKEN, trips: ROWS, token: '', log: quiet });
    assert.equal(r.status, 503);
  }
});

/* ================= ② 기간 겹침이 **실제로 거른다** ================= */

test('🔴 기간 안의 건만 온다 — 밖의 건은 안 온다', () => {
  const got = ok().body.trips;

  // 🔵 표본이 비어서 공짜로 통과하는 것을 먼저 막는다.
  assert.ok(got.length > 0, '한 줄도 안 왔다 — 아래 단언들이 전부 공짜로 통과한다');
  assert.ok(ROWS.length > got.length, '전부 다 왔다 — 거르고 있지 않다');

  const ids = got.map(t => t.id);
  // 기간 안(2026-03-08 ~ 2026-03-31)
  assert.ok(ids.includes('T20260310'), '기간 안의 건이 빠졌다');
  assert.ok(ids.includes('T20260320'), '기간 안의 건이 빠졌다');
  // 걸쳐 있는 기타 출장 — 하루라도 겹치면 와야 한다
  assert.ok(ids.includes('T20260225X'), '앞에서 걸쳐 들어온 건이 빠졌다');
  assert.ok(ids.includes('T20260328X'), '뒤로 걸쳐 나가는 건이 빠졌다');
  // 🔴 기간 밖 — 이것이 오면 거름망이 안 도는 것이다
  assert.ok(!ids.includes('T20260301'), '기간보다 앞선 건이 나왔다');
  assert.ok(!ids.includes('T20260415'), '기간보다 뒤인 건이 나왔다');
  assert.ok(!ids.includes('T20260220X'), '기간이 시작하기 전에 끝난 건이 나왔다 — 복귀일을 안 보고 있다');
  assert.equal(got.length, 4);
});

test('🔴 경계 날짜는 **포함**이다(겹치면 내준다)', () => {
  const rows = [delivery('2026-03-08', '가나다상사'), delivery('2026-03-31', '사아자기계')];
  const got = tripsBetween(rows, FROM, TO);
  assert.equal(got.length, 2, '시작일·종료일 당일이 빠졌다');

  // 하루 바깥은 빠진다 — 위 단언이 「무조건 다 통과」가 아님을 같은 줄에서 보인다.
  assert.equal(tripsBetween([delivery('2026-03-07', '가나다상사')], FROM, TO).length, 0);
  assert.equal(tripsBetween([delivery('2026-04-01', '가나다상사')], FROM, TO).length, 0);
});

test('🔴 기존 /api/trips 의 판정식과 **글자 그대로 같은 답**을 낸다', () => {
  // server.js 에 있던 식을 여기 그대로 적어 두고 맞댄다. 화면(사람이 쓰는 목록)과
  // 통로가 다르게 거르기 시작하면 화면에는 보이는데 달력에는 없는 날이 생기고,
  // 그것은 오류가 아니라 「없음」으로 보여서 아무도 신고하지 않는다.
  const before = (trips, f, t) => {
    const from = f || '', to = t || '9999';
    return trips.filter(x => x.date <= to && (x.endDate || x.date) >= from);
  };
  const cases = [
    [FROM, TO], ['', ''], [undefined, undefined], [null, null],
    ['2026-03-10', '2026-03-10'], ['2026-01-01', '2026-12-31'],
    ['2027-01-01', '2027-12-31'], ['2026-03-31', '2026-03-08'],
    ['2026-02-25', undefined], [undefined, '2026-03-01'],
  ];
  let moved = 0;
  for (const [f, t] of cases) {
    const expected = before(ROWS, f, t);
    assert.deepEqual(tripsBetween(ROWS, f, t), expected, '다르게 걸렀다: ' + JSON.stringify([f, t]));
    if (expected.length && expected.length < ROWS.length) moved += 1;
  }
  // 🔵 모든 경우가 「전부」나 「없음」이면 맞대어 본 것이 없다.
  assert.ok(moved >= 3, '거름망이 실제로 움직인 경우가 거의 없다 — 시험이 재는 것이 없다');
});

test('기간을 안 주면 전부 온다(화면의 기본값 그대로)', () => {
  assert.equal(tripsBetween(ROWS, undefined, undefined).length, ROWS.length);
  assert.equal(tripsBetween(ROWS, '', '').length, ROWS.length);
});

/* ================= ③ 칸이 하나도 안 빠졌다 ================= */

test('🔴 내주는 줄의 칸은 TRIP_FIELDS 열다섯 + id = **열여섯**이다', () => {
  // 손으로 적은 목록으로 재지 않는다 — 칸이 늘면 그 목록은 함께 늘지 않아서,
  // 「통로가 새 칸을 빠뜨렸다」를 영영 통과시킨다.
  assert.deepEqual(TRIP_FEED_FIELDS, ['id', ...TRIP_FIELDS]);
  assert.equal(TRIP_FEED_FIELDS.length, TRIP_FIELDS.length + 1);
  assert.equal(TRIP_FEED_FIELDS.length, 16);
  assert.equal(new Set(TRIP_FEED_FIELDS).size, 16, '같은 칸이 두 번 들어 있다');

  // 🔴 받는 쪽(휴가 관리 달력)이 메모에 쓰는 칸들이 사라지지 않았는지. 위가
  //    「목록끼리 같다」면 이쪽은 「그 목록에 이것들이 있다」이고, 둘은 다른 질문이다.
  for (const f of ['id', 'type', 'date', 'endDate', 'customer', 'site', 'product', 'lot',
    'serial', 'spec', 'length', 'qty', 'deliverer', 'memo', 'place', 'purpose']) {
    assert.ok(TRIP_FEED_FIELDS.includes(f), '받는 쪽이 쓰는 칸이 빠졌다: ' + f);
  }
});

test('🔴 나가는 줄마다 칸 열여섯이 **빠짐없이** 있고 값이 원본과 같다', () => {
  const got = ok().body.trips;
  assert.ok(got.length > 0, '한 줄도 안 왔다 — 아래가 공짜로 통과한다');

  for (const row of got) {
    assert.deepEqual(Object.keys(row).sort(), [...TRIP_FEED_FIELDS].sort(),
      '칸이 모자라거나 남는다: ' + row.id);

    const src = ROWS.find(r => r.id === row.id);
    assert.ok(src, '원본에 없는 줄이 나왔다: ' + row.id);
    for (const f of TRIP_FEED_FIELDS) assert.equal(row[f], src[f], `${row.id} 의 ${f} 가 달라졌다`);
  }

  // 🔵 값이 전부 빈 글자였다면 위 비교가 아무것도 안 잰 것이다.
  const filled = got.filter(r => r.customer && r.memo && r.deliverer);
  assert.ok(filled.length > 0, '잴 만한 값이 든 줄이 없다');
});

test('🔴 빈 칸은 **빈 글자 그대로** 나간다 — 빼지 않는다', () => {
  const got = ok().body.trips;
  const oneDay = got.find(t => t.id === 'T20260310');
  // 하루짜리 납품에는 복귀일·장소·목적이 없다. 키가 사라지면 받는 쪽이
  // 「키가 없다」와 「빈 글자다」 두 꼴을 다 다뤄야 한다.
  for (const f of ['endDate', 'place', 'purpose', 'spec', 'length']) {
    assert.ok(f in oneDay, '빈 칸이 통째로 빠졌다: ' + f);
    assert.equal(oneDay[f], '');
  }
});

test('🔴 원본에 **키가 아예 없는** 줄도 빈 글자로 채워 나간다', () => {
  // server.js 의 pickTrip 은 안 보낸 칸을 아예 안 만든다 — 옛날에 만든 줄에는
  // 키 자체가 없을 수 있고, 그것이 그대로 나가면 위의 두 꼴이 섞인다.
  const bare = { id: 'T-bare', type: 'RF', date: '2026-03-15', customer: '가나다상사' };
  const got = tripsFeed({
    method: 'GET', authorization: 'Bearer ' + TOKEN,
    from: FROM, to: TO, trips: [bare], token: TOKEN, log: quiet,
  }).body.trips;

  assert.equal(got.length, 1);
  assert.deepEqual(Object.keys(got[0]).sort(), [...TRIP_FEED_FIELDS].sort());
  for (const f of TRIP_FEED_FIELDS) assert.equal(typeof got[0][f], 'string', f + ' 가 글자가 아니다');
  assert.equal(got[0].place, '');
  assert.equal(got[0].customer, '가나다상사');
});

test('🔵 장부용 칸(createdAt · updatedAt)은 안 담는다', () => {
  const row = ok().body.trips[0];
  assert.ok(!('createdAt' in row));
  assert.ok(!('updatedAt' in row));
  // 원본에는 있었다 — 「원래 없어서 안 나온 것」이 아님을 같은 줄에서 보인다.
  assert.ok('createdAt' in ROWS[1]);
});

test('feedRow 는 null·undefined 를 빈 글자로 바꾼다', () => {
  const r = feedRow({ id: 'T-x', customer: null, memo: undefined, qty: 3 });
  assert.equal(r.customer, '');
  assert.equal(r.memo, '');
  assert.equal(r.qty, '3');
  assert.equal(Object.keys(r).length, 16);
});

/* ================= ④ 쓰기가 안 된다 ================= */

test('🔴 **자격이 맞아도** POST · PUT · DELETE 는 거절한다(405)', () => {
  // 🔴 자격 없는 POST 의 401 로 이것을 재면 안 된다 — 그것은 자격을 못 본
  //    것이지 쓰기를 막은 것이 아니라서, 나중에 누가 POST 를 열어도 통과한다.
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const r = ok({ method });
    assert.equal(r.status, 405, method + ' 가 거절되지 않았다');
    assert.equal(r.headers.allow, 'GET');
    assert.deepEqual(r.body, { error: 'method_not_allowed' });
    assert.ok(!r.body.trips, method + ' 가 줄을 내보냈다');
  }
});

test('🔴 쓰기 요청은 **한 줄도 바꾸지 못한다**', () => {
  const before = JSON.stringify(ROWS);
  for (const method of ['POST', 'PUT', 'DELETE']) ok({ method });
  assert.equal(JSON.stringify(ROWS), before, '원본 배열이 바뀌었다');
});

test('🔴 자격 없는 쓰기는 401 이다 — 「그 주소는 GET 만」조차 알려 주지 않는다', () => {
  const r = tripsFeed({ method: 'POST', trips: ROWS, token: TOKEN, log: quiet });
  assert.equal(r.status, 401);
  assert.ok(!r.headers.allow, '자격도 없는 요청에 무엇이 되는지 알려 줬다');
});

test('GET 만 200 이 된다', () => {
  assert.equal(ok({ method: 'GET' }).status, 200);
  assert.equal(ok({ method: 'get' }).status, 405, '소문자 get 이 통과했다');
  assert.equal(ok({ method: 'HEAD' }).status, 405);
  assert.equal(ok({ method: undefined }).status, 405);
});

/* ================= 로그에 업무 내용이 안 찍힌다 ================= */

test('🔴 거절 기록에는 **까닭의 코드**뿐이다 — 거래처·사람 이름이 안 찍힌다', () => {
  const lines = [];
  const log = (...a) => lines.push(a.join(' '));

  tripsFeed({ method: 'GET', trips: ROWS, token: TOKEN, log });
  tripsFeed({ method: 'GET', authorization: 'Bearer ' + OTHER_TOKEN, trips: ROWS, token: TOKEN, log });
  tripsFeed({ method: 'POST', authorization: 'Bearer ' + TOKEN, trips: ROWS, token: TOKEN, log });
  tripsFeed({ method: 'GET', authorization: 'Bearer ' + TOKEN, trips: ROWS, token: '', log });

  assert.equal(lines.length, 4, '거절을 적지 않았다 — 왜 막혔는지 볼 곳이 없다');
  const all = lines.join('\n');
  for (const secret of ['가나다상사', '사아자기계', '차카타공업', '홍길동', '가상1공장', TOKEN, OTHER_TOKEN]) {
    assert.ok(!all.includes(secret), '기록에 찍히면 안 되는 값이 있다: ' + secret);
  }
  assert.deepEqual(lines, [
    '[trips] 자격 거절: MISSING',
    '[trips] 자격 거절: MISMATCH',
    '[trips] 자격 거절: METHOD',
    '[trips] 자격 거절: NOT_CONFIGURED',
  ]);
});

test('🔴 통과한 요청은 아무것도 안 적는다 — 적을 만한 것이 전부 업무 내용이다', () => {
  const lines = [];
  ok({ log: (...a) => lines.push(a.join(' ')) });
  assert.deepEqual(lines, []);
});

/* ================= 자잘한 것들 ================= */

test('safeEqual 은 길이가 달라도 던지지 않는다', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', ''), true);
  assert.equal(safeEqual('가나다', '가나다'), true);
  assert.equal(safeEqual('가나다', '가나라'), false);
});

test('checkToken 은 통과하면 null 을 준다', () => {
  assert.equal(checkToken(TOKEN, 'Bearer ' + TOKEN), null);
  assert.equal(checkToken(TOKEN, 'Bearer ' + OTHER_TOKEN).code, 'MISMATCH');
  assert.equal(checkToken('', 'Bearer ' + TOKEN).code, 'NOT_CONFIGURED');
});

test('🔵 설정값 앞뒤의 공백은 털어서 견준다(.env 에서 흔하다)', () => {
  assert.equal(tripsFeed({ method: 'GET', authorization: 'Bearer ' + TOKEN, trips: ROWS, token: '  ' + TOKEN + '  ', log: quiet }).status, 200);
});

test('줄이 없거나 모양이 아니어도 서지 않는다', () => {
  for (const trips of [[], undefined, null, {}, 'x']) {
    const r = tripsFeed({ method: 'GET', authorization: 'Bearer ' + TOKEN, trips, token: TOKEN, log: quiet });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.trips, []);
  }
});

test('🔵 통로 주소는 우리가 정한 이름이다', () => {
  assert.equal(TRIPS_FEED_PATH, '/api/integration/trips');
});
