// 출장 일정을 **다른 사내 시스템에** 내주는 읽기 전용 통로.
//
//   GET /api/integration/trips?from=YYYY-MM-DD&to=YYYY-MM-DD
//   Authorization: Bearer <TRIPS_API_TOKEN>
//
// 처음 쓰는 곳은 휴가 관리(dss-leave)의 달력이다. 사람이 브라우저로 오는 것이
// 아니라 **그 집의 서버가** 우리 서버를 부른다.
//
// ── 🔴 이 통로는 tools/portal.js 와 **성격이 다르다** ──────────────────────
// 주소가 `/api/integration/` 아래로 같아 보여서 한 묶음으로 읽기 쉬운데, 그
// 둘은 이름이 같은 자리일 뿐이다:
//
//   portal.js 의 두 주소  : **이름을 우리가 정할 수 없다.** 포털이 등록된
//     시스템마다 똑같은 경로를 두드리기 때문이고(그 파일의 주석), 한 글자만
//     달라도 404 다. 부르는 쪽은 **포털**이고, 자격은 포털이 RS256 으로
//     서명한 토큰이며, 우리는 포털의 **공개키로 검증만** 한다.
//
//   이 파일의 주소      : **이름을 우리가 정한다.** 부르는 쪽은 포털이 아니라
//     사내 시스템의 서버 하나다. `/api/integration/` 아래에 둔 것은 「밖의
//     시스템이 부르는 자리」라는 뜻을 맞춘 것뿐이고, 포털과는 상관이 없다.
//
// 🔴 **그래서 portal.js 의 admit 을 빌려 쓸 수 없다.** 부르는 쪽이 포털이
//    아니라서 포털의 열쇠로 토큰을 구울 수 없고, 사람이 아니라서 세션 쿠키도
//    없다. 서버 둘이 나눠 가진 글자 하나(TRIPS_API_TOKEN)로 가른다.
//
//    이 판단은 우리가 새로 한 것이 아니다 — A/S 가 재고 관리에게 통로를 열 때
//    똑같은 자리에서 똑같이 갈랐고(RF_Service_System 의 lib/api/shared-token.ts :
//    「그쪽은 포털이 서명한 토큰을 푸는 것이다 … 포털의 열쇠로 토큰을 구울 수
//    없다. 사람도 아니므로 세션도 아니다」), 그 거울상이 재고 관리의
//    lib/api/token-gate.ts 다. 아래 네 가지는 그 두 집에서 그대로 옮겨 왔다.
//
// ── 🔴 판정을 server.js 에 적지 않는다 ────────────────────────────────────
// tools/auth.js 의 entryPlan · tools/portal.js 와 같은 까닭이다. 요청 처리
// 한가운데 적은 if 는 서버를 띄워야만 돌려 볼 수 있어서, **막아야 하는 경우**를
// 시험으로 물을 수 없다. 자격도 **메서드도** 여기서 가른다 — 「GET 만」을
// server.js 의 라우팅 if 로 적으면 「POST 로 두드리면 거절된다」를 시험으로
// 물을 수 없게 된다. 아래 tripsFeed 는 `{ status, headers, body }` 를 돌려주기만
// 하고 server.js 는 그대로 적는다(sendPlan).

const { timingSafeEqual } = require('crypto');
// 🔴 머리말 읽는 법을 **두 벌로 적지 않는다.** 통로마다 베껴 적으면 그중
//    하나는 반드시 덜 검토되고, 덜 검토된 쪽이 열려 있는 문이 된다
//    (portal.js 의 admit 을 한 자리에 모은 것과 같은 까닭). 이 함수는 포털과
//    상관없는 `Bearer <값>` 해석기라 자격 방식이 달라도 그대로 쓸 수 있다.
const { readBearerToken } = require('./portal');

/**
 * 🔵 **이 이름은 우리가 정했다**(위 머리말). 받는 쪽(dss-leave)과 글자를
 *    맞춰야 하는 값이라, 바꾸면 그 집도 함께 고쳐야 한다.
 */
const TRIPS_FEED_PATH = '/api/integration/trips';

/**
 * 한 줄에 사람이 적는 칸들. **server.js 의 pickTrip 이 이 목록으로 받아 거른다**
 * (여기 없는 칸은 저장되지 않는다).
 *
 * 🔴 server.js 가 아니라 여기에 둔 까닭: 이 목록이 곧 내주는 줄의 **계약서**인데
 *    (아래 TRIP_FEED_FIELDS), server.js 는 require 하는 순간 서버가 떠서 시험이
 *    꺼내 볼 수 없다. 칸이 하나 늘었을 때 「통로가 그 칸을 빠뜨렸다」를 잡으려면
 *    시험이 **진짜 목록**을 집어야 한다 — 손으로 베껴 적은 목록은 함께 늘어나
 *    주지 않아서 영영 통과한다.
 */
const TRIP_FIELDS = ['type', 'date', 'customer', 'site', 'product', 'lot', 'serial',
  'spec', 'length', 'qty', 'deliverer', 'memo', 'endDate', 'place', 'purpose'];

/**
 * 🔴 **내주는 줄의 칸 — 열여섯.** 위 열다섯 + `id`.
 *
 * `id` 를 더하는 까닭: 받는 쪽이 달력에 그린 줄을 다시 가리킬 열쇠가 필요하다.
 * 🔴 그래서 「TRIP_FIELDS 에서 끌어온다」만으로는 모자란다 — `id` 는 사람이 적는
 *    칸이 아니라 server.js 의 POST 처리기가 붙이는 값이라 그 목록에 없다.
 *
 * 🔵 `createdAt`/`updatedAt` 은 **안 담는다.** 받는 쪽이 쓰지 않는 장부용 값이고
 *    (달력은 날짜·거래처·메모를 그린다), 내주는 것은 적을수록 좋다. 나중에 받는
 *    쪽이 「언제 바뀌었나」가 필요해지면 그때 둘을 더하면 된다 — 칸을 더하는 것은
 *    받는 쪽을 안 깨뜨리지만, 빼는 것은 깨뜨린다.
 */
const TRIP_FEED_FIELDS = ['id', ...TRIP_FIELDS];

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * 기간이 겹치는 줄만 고른다.
 *
 * 🔴 **`GET /api/trips`(사람이 쓰는 화면)와 이 통로가 같은 함수를 쓴다.** 베껴
 *    적지 않은 까닭: 둘이 다르게 거르기 시작하면 화면에는 보이는데 달력에는
 *    없는 날(또는 그 반대)이 생기고, 그것은 오류가 아니라 **「없음」**으로 보여서
 *    아무도 신고하지 않는다.
 *
 * 판정식은 화면 쪽에 있던 것 그대로다 — 기타 출장처럼 여러 날에 걸친 일정은
 * 그 기간과 **하루라도 겹치면** 내준다. 하루짜리(RF·MB·CABLE)는 endDate 가 빈
 * 글자라 date 로 양쪽을 잰다.
 *
 * 🔴 기본값도 화면 쪽에 있던 것 그대로다(`from` 없으면 `''` · `to` 없으면
 *    `'9999'`). 날짜가 `YYYY-MM-DD` 라 글자 비교가 곧 날짜 비교이고, `''` 은 어떤
 *    날짜보다 작고 `'9999'` 는 어떤 날짜보다 크다. 🔴 `||` 인 것은 일부러다 —
 *    `?from=` 처럼 **빈 글자로 온 것도 「안 준 것」**으로 본다(`??` 로 바꾸면
 *    빈 글자가 그대로 쓰여 화면의 지금 동작과 달라진다).
 */
function tripsBetween(trips, from, to) {
  const lo = from || '';
  const hi = to || '9999';
  if (!Array.isArray(trips)) return [];
  return trips.filter(t => t.date <= hi && (t.endDate || t.date) >= lo);
}

/**
 * 한 줄을 내보낼 모양으로. **칸 열여섯이 언제나 다 있다.**
 *
 * 🔴 **빈 칸을 빼지 않는다.** 「없는 칸은 빼서 보낸다」를 여기서 하면 받는 쪽이
 *    「키가 없다」와 「빈 글자다」 **두 꼴**을 다 다뤄야 한다. 이 집의 줄은 거의
 *    모든 칸이 빈 글자라(하루짜리 납품에는 place·purpose 가 없다) 그 두 꼴이
 *    줄마다 뒤섞인다. 가리는 것은 받는 쪽 화면의 일이다.
 *
 * 🔴 그래서 **키가 아예 없는 줄도 빈 글자로 채운다.** server.js 의 pickTrip 은
 *    안 보낸 칸을 아예 안 만들어서, 화면이 옛날에 만든 줄에는 키 자체가 없을 수
 *    있다. 그것이 그대로 나가면 위의 두 꼴이 된다.
 */
function feedRow(row) {
  const out = {};
  for (const f of TRIP_FEED_FIELDS) {
    const v = row == null ? undefined : row[f];
    out[f] = v === undefined || v === null ? '' : String(v);
  }
  return out;
}

/**
 * 길이가 새지 않는 글자 비교. `timingSafeEqual` 은 길이가 다르면 **던지므로**
 * 먼저 가른다 — 길이는 어차피 머리말 길이로 드러난다.
 *
 * (A/S 의 lib/api/shared-token.ts · 재고 관리의 lib/api/token-gate.ts 와 같은 모양.)
 */
function safeEqual(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * 자격을 본다. 통과하면 `null`, 막히면 그대로 내보낼 계획이 온다.
 *
 * 🔴🔴 **토큰이 설정되지 않았으면 통로가 닫힌 것**(503)이다. 비어 있다고 열어
 *     두면 환경변수를 빠뜨린 서버가 **조용히 전부 내주는 문**이 된다. 이 집은
 *     거래처(customer)가 **빈 적이 없는 필수 칸**이라(server.js 의 tripError),
 *     그 사고는 곧 **거래처 목록이 통째로 나가는 것**이다. 열려 있는 쪽으로
 *     기울면 아무 증상이 없어서 아무도 모른다 — 실수는 닫히는 쪽으로 기운다.
 *
 * 🔴 자격이 없거나 틀리면 401 + `www-authenticate: Bearer`. **왜 거절했는지는
 *    밖으로 내보내지 않는다** — 맞혀 가며 두드릴 실마리가 된다(portal.js 의
 *    admit · backchannelLogout 과 같은 판단). 까닭은 서버 기록에만 남는다.
 */
function checkToken(configured, authorization) {
  const want = typeof configured === 'string' ? configured.trim() : '';
  if (!want) {
    return {
      code: 'NOT_CONFIGURED',
      plan: { status: 503, headers: { ...NO_STORE }, body: { error: 'not_configured' } },
    };
  }

  const got = readBearerToken(authorization);
  if (!got || !safeEqual(got, want)) {
    return {
      code: got ? 'MISMATCH' : 'MISSING',
      plan: {
        status: 401,
        // 규격이 정한 머리말. 부르는 쪽이 「자격이 필요하다」를 알아볼 자리다.
        headers: { ...NO_STORE, 'www-authenticate': 'Bearer' },
        body: { error: 'invalid_token' },
      },
    };
  }

  return null;
}

/**
 * 통로 그 자체. `{ status, headers, body }` 를 돌려준다.
 *
 *   method        req.method
 *   authorization Authorization 머리말 — 🔴 **쿼리로 받지 않는다.** 쿼리는 서버
 *                 접근 기록과 브라우저 히스토리에 **그대로** 남아, 한 번 실리면
 *                 그 값을 다시 발급해야 한다.
 *   from · to     기간. 없으면 위 tripsBetween 의 기본값.
 *   trips         줄 목록. 🔴 **파일을 여기서 읽지 않는다** — server.js 가 들고
 *                 있는 TRIPS 를 받는다. 그래야 시험이 **가짜 배열**로 잴 수 있고,
 *                 운영 자료(data/trips.json)에 손이 닿을 일이 없다.
 *   token         TRIPS_API_TOKEN. 부를 때마다 받으므로 시험이 갈아 끼울 수 있다.
 *
 * ── 🔴 가르는 차례: 자격이 **메서드보다 먼저**다 ──────────────────────────
 * 자격 없이 POST 로 두드린 사람에게는 「그 주소는 GET 만 받는다」조차 알려 주지
 * 않는다. 이 집에 이미 있는 판단을 따랐다 — portal.js 의 saveNotificationSettings
 * 가 거절(403)을 주기 전에 자격을 먼저 보는 것과 같은 자리다(「자격 없는
 * 사람에게는 「저장할 것이 없다」조차 알려 주지 않는다」).
 *
 * 🔴 그래서 **자격이 맞는 사람의 POST 가 405 다.** 「쓰기가 안 된다」는 그 자리에서
 *    물어야 한다 — 자격 없는 POST 의 401 은 자격을 못 본 것이지 쓰기를 막은 것이
 *    아니라서, 그것만 재면 나중에 누가 POST 를 열어도 시험이 그대로 통과한다.
 */
function tripsFeed({ method, authorization, from, to, trips, token, log = console.error } = {}) {
  const denied = checkToken(token, authorization);
  if (denied) {
    // 🔴 남기는 것은 **까닭의 코드 하나뿐**이다. 거래처·사람 이름은 물론이고
    //    건수도 안 적는다 — 이 집은 권한 구분이 없어 로그가 유일하게 남는
    //    기록이고, 거기에 업무 내용이 쌓이기 시작하면 그 자체가 새는 자리가 된다.
    log('[trips] 자격 거절: ' + denied.code);
    return denied.plan;
  }

  // 🔴 **읽기 전용이다.** 여기로는 못 만들고 못 고치고 못 지운다. 쓰는 길은
  //    사람이 로그인해 쓰는 화면(/api/trips)뿐이다.
  if (method !== 'GET') {
    log('[trips] 자격 거절: METHOD');
    return {
      status: 405,
      // 규격이 405 에 요구하는 머리말. 무엇이 되는지만 알려 준다.
      headers: { ...NO_STORE, allow: 'GET' },
      body: { error: 'method_not_allowed' },
    };
  }

  // 🔵 통과한 요청은 **아무것도 안 적는다.** 적을 만한 것이 전부 업무 내용이다.
  return {
    status: 200,
    headers: { ...NO_STORE },
    body: { trips: tripsBetween(trips, from, to).map(feedRow) },
  };
}

module.exports = {
  tripsFeed,
  tripsBetween,
  feedRow,
  checkToken,
  safeEqual,
  TRIPS_FEED_PATH,
  TRIP_FIELDS,
  TRIP_FEED_FIELDS,
};
