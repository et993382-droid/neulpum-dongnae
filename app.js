/* 늘품동네 — 2탭 PWA (외부 라이브러리 없음)
   탭 1 · 서울형 키즈카페 지금 빈자리 / 탭 2 · 동네 복지관 모집
   API_BASE(config.js 또는 ?api=)가 있으면 실서버(/kidscafe, /welfare)로 자동 전환, 실패 시 실측 스냅샷으로 폴백 */
(function () {
  'use strict';

  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  var params = new URLSearchParams(location.search);
  var API_BASE = String(
    (window.NEULPUM_DONGNAE_CONFIG && window.NEULPUM_DONGNAE_CONFIG.API_BASE) || params.get('api') || ''
  ).replace(/\/+$/, '');

  var state = {
    tab: 'kidscafe',
    mode: 'seed', // seed | live | fallback
    kc: { gu: '전체', date: null, age: '전체', sort: 'dist' },
    wf: { gu: '전체', status: 'all' },
    kcModel: null,
    wfModel: null,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ESC_MAP[c];
    });
  }

  function ymdDow(ymd) {
    var d = new Date(ymd + 'T00:00:00Z');
    return DOW[d.getUTCDay()];
  }

  function fmtDate(ymd) {
    if (!ymd) return '';
    return Number(ymd.slice(5, 7)) + '/' + Number(ymd.slice(8, 10)) + '(' + ymdDow(ymd) + ')';
  }

  function kstDate(iso) {
    if (!iso) return null;
    var t = Date.parse(iso);
    if (isNaN(t)) return null;
    return new Date(t + 9 * 3600 * 1000);
  }

  function fmtStamp(iso) {
    var k = kstDate(iso);
    if (!k) return '';
    var hh = String(k.getUTCHours()).padStart(2, '0');
    var mi = String(k.getUTCMinutes()).padStart(2, '0');
    return Number(k.getUTCMonth() + 1) + '/' + Number(k.getUTCDate()) + ' ' + hh + ':' + mi;
  }

  function fmtDay(iso) {
    var k = kstDate(iso);
    if (!k) return '';
    return Number(k.getUTCMonth() + 1) + '/' + Number(k.getUTCDate());
  }

  function fmtStampLong(iso) {
    var k = kstDate(iso);
    if (!k) return '미상';
    var hh = String(k.getUTCHours()).padStart(2, '0');
    var mi = String(k.getUTCMinutes()).padStart(2, '0');
    return k.getUTCFullYear() + '.' + String(k.getUTCMonth() + 1).padStart(2, '0') + '.' + String(k.getUTCDate()).padStart(2, '0') + ' ' + hh + ':' + mi + ' KST';
  }

  function todayKst() {
    return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function fetchJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }

  /* ---------------------------------------------------------------- 데이터 */
  function loadAll() {
    var live = null;
    if (API_BASE) {
      live = fetchJson(API_BASE + '/kidscafe')
        .then(function (base) {
          var dates = base.dates || [];
          var jobs = dates.map(function (d) {
            return fetchJson(API_BASE + '/kidscafe?date=' + encodeURIComponent(d));
          });
          return Promise.all([fetchJson(API_BASE + '/welfare')].concat(jobs)).then(function (all) {
            var wf = all[0];
            var flat = [];
            all.slice(1).forEach(function (r) {
              (r.items || []).forEach(function (item) {
                flat.push(
                  Object.assign({}, item, {
                    date: item.date || r.date,
                    dataState: item.dataState || (item.available ? (item.remaining > 0 ? 'open' : 'full') : 'no_data'),
                  })
                );
              });
            });
            return {
              mode: 'live',
              kc: { flat: flat, dates: dates, updatedAt: base.updatedAt, notice: null },
              wf: { items: wf.items || [], sources: wf.sources || [], updatedAt: wf.updatedAt, asOf: wf.asOf },
            };
          });
        })
        .catch(function (err) {
          console.warn('[늘품동네] API 연결 실패 → 스냅샷으로 표시', err);
          return null;
        });
    }
    return Promise.resolve(live).then(function (ok) {
      if (ok) return ok;
      return Promise.all([fetchJson('./data/kidscafe-seed.json'), fetchJson('./data/welfare-seed.json')]).then(function (res) {
        var kcSeed = res[0];
        var wfSeed = res[1];
        var flat = [];
        kcSeed.items.forEach(function (f) {
          kcSeed.dates.forEach(function (d) {
            var a = (f.availability && f.availability[d]) || { available: false, remaining: 0, slots: [], status: 'no_data' };
            flat.push(
              Object.assign({}, f, {
                date: d,
                available: !!a.available,
                remaining: a.remaining == null ? 0 : a.remaining,
                slots: a.slots || [],
                dataState: a.status || (a.available ? (a.remaining > 0 ? 'open' : 'full') : 'no_data'),
              })
            );
          });
        });
        return {
          mode: API_BASE ? 'fallback' : 'seed',
          kc: { flat: flat, dates: kcSeed.dates, updatedAt: kcSeed.snapshotAt, notice: kcSeed.openNotice },
          wf: { items: wfSeed.items, sources: wfSeed.sources, updatedAt: wfSeed.snapshotAt, asOf: wfSeed.statusAsOf },
        };
      });
    });
  }

  /* ------------------------------------------------------------- 연결 배지 */
  function renderConn() {
    var el = $('connBadge');
    var txt = $('connText');
    el.classList.remove('is-live', 'is-fallback');
    var right = '';
    if (state.mode === 'live') {
      el.classList.add('is-live');
      txt.textContent = '실시간 연결 · ' + (fmtStamp(state.kcModel.updatedAt || state.wfModel.updatedAt) || '수집 대기') + ' 수집';
    } else if (state.mode === 'fallback') {
      el.classList.add('is-fallback');
      txt.textContent = 'API 연결 실패 · 실측 스냅샷 표시 중';
      right = '키즈카페 ' + fmtDay(state.kcModel.updatedAt) + ' · 복지관 ' + fmtDay(state.wfModel.updatedAt);
    } else {
      txt.textContent = 'API 미연결 · 실측 스냅샷 표시 중';
      right = '키즈카페 ' + fmtDay(state.kcModel.updatedAt) + ' · 복지관 ' + fmtDay(state.wfModel.updatedAt);
    }
    var r = el.querySelector('.conn-right');
    if (!r) {
      r = document.createElement('span');
      r.className = 'conn-right';
      el.appendChild(r);
    }
    r.textContent = right;
    r.hidden = !right;
  }

  /* ---------------------------------------------------------- 탭 1 키즈카페 */
  function shortName(name) {
    return String(name || '')
      .replace(/^서울형 키즈카페\s*/, '')
      .replace(/\s*\(동작키즈카페\)$/, '')
      .replace(/^(동작구|관악구)\s+/, '');
  }

  function stateOf(i) {
    return i.dataState || (i.available ? (i.remaining > 0 ? 'open' : 'full') : 'no_data');
  }

  function distText(km) {
    if (km == null) return '거리 미상';
    return '상도역 ' + (km < 1 ? km.toFixed(2) : km.toFixed(1)) + 'km';
  }

  function byDist(a, b) {
    var da = a.distKm == null ? 999 : a.distKm;
    var db = b.distKm == null ? 999 : b.distKm;
    return da - db;
  }

  function kcFiltered() {
    var m = state.kcModel;
    var s = state.kc;
    var items = m.flat.filter(function (i) {
      return i.date === s.date;
    });
    if (s.gu !== '전체') items = items.filter(function (i) { return i.gu === s.gu; });
    if (s.age === '0-6') items = items.filter(function (i) { return (i.ageBands || []).indexOf('0-6') >= 0; });
    if (s.age === '초등') items = items.filter(function (i) { return (i.ageBands || []).indexOf('elem') >= 0; });
    items.sort(function (a, b) {
      if (s.sort === 'seats') {
        var r = (b.available ? b.remaining || 0 : -1) - (a.available ? a.remaining || 0 : -1);
        return r !== 0 ? r : byDist(a, b);
      }
      return byDist(a, b);
    });
    return items;
  }

  function kcSlotsHtml(i) {
    var st = stateOf(i);
    if (st === 'no_data') return '<span class="kc-slots is-muted">캘린더 정보 없음</span>';
    if (st === 'no_slots') return '<span class="kc-slots is-muted">예약가능 표시 · 회차 정보 없음</span>';
    if (!i.slots || !i.slots.length) return '<span class="kc-slots is-muted">예약 가능한 회차 없음</span>';
    var parts = i.slots.map(function (s) {
      return s.round + '회 ' + (s.remaining || 0);
    });
    var cls = i.remaining > 0 ? 'kc-slots' : 'kc-slots is-muted';
    return '<span class="' + cls + '">회차별 ' + esc(parts.join(' · ')) + '</span>';
  }

  function kcDetailHtml(i) {
    var rows = [];
    if (i.address) rows.push(['주소', esc(i.address)]);
    if (i.phone) rows.push(['전화', '<a href="tel:' + esc(String(i.phone).replace(/[^0-9+]/g, '')) + '">' + esc(i.phone) + '</a>']);
    if (i.openDays || i.closedDays) {
      rows.push(['운영', esc([i.openDays ? '운영 ' + i.openDays : '', i.closedDays ? '휴관 ' + i.closedDays : ''].filter(Boolean).join(' · '))]);
    }
    if (i.hoursTimes && i.hoursTimes.length) rows.push(['회차', esc(i.hoursTimes.join(', '))]);
    if (i.feeText) rows.push(['이용료', esc(i.feeText)]);
    if (i.detailUrl) rows.push(['안내', '<a href="' + esc(i.detailUrl) + '" target="_blank" rel="noopener">우리동네키움포털 이용안내 ↗</a>']);
    return (
      '<div class="kc-detail" hidden><dl>' +
      rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') +
      '</dl></div>'
    );
  }

  function kcRowHtml(i) {
    var guCls = i.gu === '동작구' ? 'gu-dongjak' : 'gu-gwanak';
    var age = i.ageMin != null && i.ageMax != null ? i.ageMin + '~' + i.ageMax + '세' : (i.ageRaw || '연령 미상');
    var sub = [age, i.openDays ? '운영 ' + i.openDays : '', distText(i.distKm)].filter(Boolean).join(' · ');
    var seats;
    var cap;
    var st = stateOf(i);
    if (st === 'no_data') {
      seats = '<div class="seats is-zero">–</div>';
      cap = '정보 없음';
    } else if (st === 'no_slots') {
      seats = '<div class="seats is-zero">–</div>';
      cap = '회차 미표시';
    } else if (st === 'full' || !(i.remaining > 0)) {
      seats = '<div class="seats is-zero">0</div>';
      cap = '마감';
    } else {
      seats = '<div class="seats">' + i.remaining + '<small>석</small></div>';
      cap = '남은 자리';
    }
    var reserve = i.reserveUrl
      ? '<a class="btn-reserve" href="' + esc(i.reserveUrl) + '" target="_blank" rel="noopener">예약</a>'
      : '<span class="btn-reserve is-off">링크 없음</span>';
    return (
      '<li class="row kc-row" data-fid="' + esc(i.fcltyId) + '">' +
      '<button class="kc-toggle" type="button" aria-expanded="false">' +
      '<span class="kc-top"><span class="badge ' + guCls + '">' + esc(String(i.gu || '').replace('구', '')) + '</span>' +
      '<span class="row-title">' + esc(shortName(i.name)) + '</span></span>' +
      '<span class="row-sub">' + esc(sub) + '</span>' +
      kcSlotsHtml(i) +
      '</button>' +
      '<div class="kc-side">' + seats + '<div class="seats-cap">' + cap + '</div>' + reserve + '</div>' +
      kcDetailHtml(i) +
      '</li>'
    );
  }

  function renderKcFilters() {
    var m = state.kcModel;
    var s = state.kc;
    var dayItems = m.flat.filter(function (i) { return i.date === s.date; });
    var guCount = function (gu) {
      return gu === '전체' ? dayItems.length : dayItems.filter(function (i) { return i.gu === gu; }).length;
    };
    var base = dayItems.filter(function (i) { return s.gu === '전체' || i.gu === s.gu; });
    var ageCount = function (band) {
      if (band === '전체') return base.length;
      return base.filter(function (i) { return (i.ageBands || []).indexOf(band) >= 0; }).length;
    };
    var guHtml = ['전체', '동작구', '관악구'].map(function (g) {
      return '<button type="button" class="chip' + (s.gu === g ? ' is-active' : '') + '" data-kfilter="gu" data-value="' + g + '">' + g + '<span class="num">' + guCount(g) + '</span></button>';
    }).join('');
    var dateHtml = (m.dates || []).map(function (d) {
      var openN = m.flat.filter(function (i) { return i.date === d && i.available && i.remaining > 0; }).length;
      return '<button type="button" class="chip' + (s.date === d ? ' is-active' : '') + '" data-kfilter="date" data-value="' + d + '">' + fmtDate(d) + '<span class="num">' + openN + '</span></button>';
    }).join('');
    var ageHtml = [['전체', '전체'], ['0-6', '0~6세'], ['elem', '초등']].map(function (a) {
      return '<button type="button" class="chip' + (s.age === a[0] ? ' is-active' : '') + '" data-kfilter="age" data-value="' + a[0] + '">' + a[1] + '<span class="num">' + ageCount(a[0]) + '</span></button>';
    }).join('');
    var sortHtml =
      '<button type="button" data-ksort="dist" class="' + (s.sort === 'dist' ? 'is-active' : '') + '">거리순</button>' +
      '<button type="button" data-ksort="seats" class="' + (s.sort === 'seats' ? 'is-active' : '') + '">잔여석순</button>';
    $('kcFilters').innerHTML =
      '<div class="frow" role="group" aria-label="자치구">' + guHtml + '</div>' +
      '<div class="frow" role="group" aria-label="날짜">' + dateHtml + '</div>' +
      '<div class="frow frow-split"><div class="chips" role="group" aria-label="연령">' + ageHtml + '</div>' +
      '<div class="sort" role="group" aria-label="정렬">' + sortHtml + '</div></div>';
  }

  function renderKidscafe() {
    var m = state.kcModel;
    $('kcCalloutText').innerHTML =
      '<b>매주 화 11:00</b> 다음 주 예약 오픈 · ' +
      (state.mode === 'live' ? esc(fmtStamp(m.updatedAt)) + ' 수집' : '실측 스냅샷 ' + esc(fmtStamp(m.updatedAt)));
    renderKcFilters();
    var list = kcFiltered();
    var total = 0;
    var openN = 0;
    var noData = 0;
    var noSlots = 0;
    list.forEach(function (i) {
      var st = stateOf(i);
      if (st === 'no_data') { noData += 1; return; }
      if (st === 'no_slots') { noSlots += 1; return; }
      total += i.remaining || 0;
      if (i.remaining > 0) openN += 1;
    });
    $('kcSummary').innerHTML = list.length
      ? '<b>' + fmtDate(state.kc.date) + '</b><span class="sep">·</span>' + list.length + '곳 중 <b>' + openN + '곳</b> 빈자리<span class="sep">·</span>총 <b>' + total + '석</b>' + (noSlots ? '<span class="sep">·</span>회차 미표시 ' + noSlots + '곳' : '') + (noData ? '<span class="sep">·</span>정보 없음 ' + noData + '곳' : '')
      : '표시할 시설이 없습니다.';
    $('kcList').innerHTML = list.length
      ? list.map(kcRowHtml).join('')
      : '<li class="empty">조건에 맞는 키즈카페가 없어요.</li>';
    $('kcFineprint').innerHTML =
      '<span class="fp-row"><b>실측 스냅샷</b> · ' + esc(fmtStampLong(m.updatedAt)) + ' 우리동네키움포털 예약 캘린더 조회 기준(동작 18 · 관악 7 = 25곳)</span>' +
      '<span class="fp-row"><b>실시간 갱신</b> · API 연결 시 매일 08:30 · 매주 화 11:05/17:00(KST) 자동 수집. 잔여석은 회차별 「예약가능인원 − 예약인원」</span>' +
      '<span class="fp-row"><b>예약</b> · 우리동네키움포털 로그인 후 직접 예약(자동 예약·결제 없음). 시설을 누르면 주소·전화·회차 시간·이용료가 펼쳐집니다.</span>';
  }

  /* ----------------------------------------------------------- 탭 2 복지관 */
  var WF_ORDER = { open: 0, upcoming: 1, guide: 2, unknown: 3, closed: 4 };

  function wfAll() {
    return state.wfModel.items.map(function (i) {
      return Object.assign({}, i, {
        status: i.status || 'unknown',
        statusLabel: i.statusLabel || '기간 미상',
        statusNote: i.statusNote || '',
      });
    });
  }

  function wfFiltered() {
    var s = state.wf;
    var items = wfAll();
    if (s.gu !== '전체') items = items.filter(function (i) { return i.district === s.gu; });
    if (s.status === 'open') items = items.filter(function (i) { return i.status === 'open' || i.status === 'upcoming'; });
    items.sort(function (a, b) {
      var o = (WF_ORDER[a.status] == null ? 9 : WF_ORDER[a.status]) - (WF_ORDER[b.status] == null ? 9 : WF_ORDER[b.status]);
      if (o !== 0) return o;
      return String(b.postedDate || '').localeCompare(String(a.postedDate || ''));
    });
    return items;
  }

  function wfRowHtml(i) {
    var period = i.applyPeriod || i.statusNote || '미표기';
    var meta = [];
    meta.push('<span class="badge center">' + esc(i.centerShort || i.centerName || '복지관') + '</span>');
    meta.push('<span class="dist">' + esc(i.district || '') + '</span>');
    if (i.category) meta.push('<span class="cat">' + esc(i.category) + '</span>');
    var lines = [];
    if (i.target) lines.push('<p class="row-sub"><span class="k">대상</span>' + esc(i.target) + '</p>');
    lines.push(
      '<p class="row-sub"><span class="k">기간</span>' + esc(period) +
        '<span class="sep">·</span><span class="k">게시</span>' + esc(i.postedDate || '미상') + '</p>'
    );
    return (
      '<li class="row wf-row' + (i.status === 'closed' ? ' is-closed' : '') + '">' +
      '<div class="wf-meta">' + meta.join('') + '</div>' +
      '<h3 class="row-title">' + esc(i.title) + '</h3>' +
      lines.join('') +
      '<div class="wf-foot"><span class="status s-' + esc(i.status) + '">' + esc(i.statusLabel) + '</span>' +
      '<a class="link-out" href="' + esc(i.sourceUrl) + '" target="_blank" rel="noopener">원문 보기 ↗</a></div>' +
      '</li>'
    );
  }

  function renderWfFilters() {
    var all = wfAll();
    var s = state.wf;
    var guCount = function (g) {
      return g === '전체' ? all.length : all.filter(function (i) { return i.district === g; }).length;
    };
    var base = all.filter(function (i) { return s.gu === '전체' || i.district === s.gu; });
    var actionN = base.filter(function (i) { return i.status === 'open' || i.status === 'upcoming'; }).length;
    var guHtml = ['전체', '동작구', '관악구'].map(function (g) {
      return '<button type="button" class="chip' + (s.gu === g ? ' is-active' : '') + '" data-wfilter="gu" data-value="' + g + '">' + g + '<span class="num">' + guCount(g) + '</span></button>';
    }).join('');
    var stHtml =
      '<button type="button" class="chip' + (s.status === 'open' ? ' is-active' : '') + '" data-wfilter="status" data-value="open">접수중만<span class="num">' + actionN + '</span></button>' +
      '<button type="button" class="chip' + (s.status === 'all' ? ' is-active' : '') + '" data-wfilter="status" data-value="all">전체<span class="num">' + base.length + '</span></button>';
    $('wfFilters').innerHTML =
      '<div class="frow" role="group" aria-label="자치구">' + guHtml + '</div>' +
      '<div class="frow" role="group" aria-label="상태">' + stHtml + '</div>';
  }

  function renderWelfare() {
    var m = state.wfModel;
    var all = wfAll();
    var openN = 0;
    var upN = 0;
    all.forEach(function (i) {
      if (i.status === 'open') openN += 1;
      else if (i.status === 'upcoming') upN += 1;
    });
    var centerN = (m.sources || []).length || 8;
    $('wfHero').innerHTML =
      '<p class="hero-kicker">동작·관악 ' + centerN + '개 기관 게시판 · ' + esc(fmtStamp(m.updatedAt)) + ' 수집</p>' +
      '<h2 class="hero-big"><b>' + (openN + upN) + '</b>건<span>지금 신청·예정</span></h2>' +
      '<p class="hero-sub">전체 ' + all.length + '건 · 접수중 ' + openN + ' · 예정 ' + upN + ' · 나머지 ' + (all.length - openN - upN) + '건은 안내·마감 아카이브</p>';
    renderWfFilters();
    var list = wfFiltered();
    $('wfList').innerHTML = list.length ? list.map(wfRowHtml).join('') : '<li class="empty">조건에 맞는 모집 소식이 없어요.</li>';

    var sources = m.sources || [];
    var activeN = sources.filter(function (s) { return s.status === 'active'; }).length;
    var boardN = sources.filter(function (s) { return s.status === 'active' || s.status === 'geo_blocked_recheck'; }).length;
    var hs = sources.filter(function (s) { return s.key === 'heukseok'; })[0];
    $('wfStatic').innerHTML =
      '<h2><span class="tag">수동 확인</span>중앙사회복지관은 자동 수집에서 빠져 있어요</h2>' +
      '<p>공지사항 게시판은 행정 공지 전용이고, 프로그램 신청 페이지는 게시판이 아닌 정적 신청서 폼(EUC-KR)이라 일일 수집을 하지 않습니다. 프로그램 일정·신청은 기관 페이지에서 직접 확인해 주세요.</p>' +
      '<a href="https://www.causwc.or.kr/program/program_apply.html" target="_blank" rel="noopener">중앙사회복지관 프로그램 신청 페이지 ↗</a>';

    var asOf = m.asOf || String(m.updatedAt || '').slice(0, 10);
    $('wfFineprint').innerHTML =
      '<span class="fp-row"><b>수집 방식</b> · 활성 ' + boardN + '개 게시판(오늘 정상 ' + activeN + '곳) 공개 목록을 1일 1회 읽기 전용으로 읽고(사이트 간 1.5초 간격) 제목+주소 해시로 중복을 건너뜁니다. 채용·입찰·업무추진비 등 행정 글은 키워드로 제외했습니다.</span>' +
      (hs && hs.status !== 'active'
        ? '<span class="fp-row"><b>흑석복지관</b> · ' + esc(hs.note || '해외 IP 차단(HTTP 403)으로 미관측. AWS 서울 리전 배포 후 재검증 예정') + '</span>'
        : '') +
      '<span class="fp-row"><b>접수 상태</b> · 게시된 모집기간 문구를 ' + esc(asOf) + ' 기준으로 해석한 값입니다(접수중·예정·안내·기간 미상·마감). 신청 전 원문 링크에서 꼭 확인하세요.</span>';
  }

  /* ---------------------------------------------------------------- 공통 UI */
  function renderFoot() {
    $('foot').innerHTML =
      '<b>늘품동네</b> · 동작·관악 복지관 모집 + 서울형 키즈카페 빈자리 (MVP 초안)<br>' +
      '키즈카페 스냅샷 ' + esc(fmtStampLong(state.kcModel.updatedAt)) + ' · 복지관 스냅샷 ' + esc(fmtStampLong(state.wfModel.updatedAt)) + '<br>' +
      '출처: 우리동네키움포털(umppa.seoul.go.kr/icare) · 동작·관악 복지관 공개 게시판 · 예약·신청은 각 기관에서 직접(자동 예약 없음)';
  }

  function setTab(tab) {
    state.tab = tab;
    var tabs = document.querySelectorAll('.tab');
    Array.prototype.forEach.call(tabs, function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('panel-kidscafe').hidden = tab !== 'kidscafe';
    $('panel-welfare').hidden = tab !== 'welfare';
    if (window.history && history.replaceState) {
      history.replaceState(null, '', location.pathname + location.search + '#' + tab);
    }
    window.scrollTo(0, 0);
  }

  function bindEvents() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () {
        setTab(b.getAttribute('data-tab'));
      });
    });
    $('kcFilters').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-kfilter')) {
        state.kc[b.getAttribute('data-kfilter')] = b.getAttribute('data-value');
        renderKidscafe();
      } else if (b.hasAttribute('data-ksort')) {
        state.kc.sort = b.getAttribute('data-ksort');
        renderKidscafe();
      }
    });
    $('wfFilters').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      state.wf[b.getAttribute('data-wfilter')] = b.getAttribute('data-value');
      renderWelfare();
    });
    $('kcList').addEventListener('click', function (e) {
      var t = e.target.closest('.kc-toggle');
      if (!t) return;
      var li = t.closest('.kc-row');
      var d = li.querySelector('.kc-detail');
      var open = d.hidden;
      d.hidden = !open;
      t.setAttribute('aria-expanded', String(open));
      li.classList.toggle('is-open', open);
    });
  }

  function init() {
    bindEvents();
    var initial = String(location.hash || '').replace('#', '');
    if (initial === 'welfare') setTab('welfare');
    loadAll()
      .then(function (d) {
        state.mode = d.mode;
        state.kcModel = d.kc;
        state.wfModel = d.wf;
        var dates = d.kc.dates || [];
        var today = todayKst();
        state.kc.date = dates.indexOf(today) >= 0 ? today : dates[dates.length - 1] || null;
        renderConn();
        renderKidscafe();
        renderWelfare();
        renderFoot();
      })
      .catch(function (err) {
        console.error('[늘품동네] 데이터 로드 실패', err);
        $('connText').textContent = '데이터를 불러오지 못했습니다';
        $('kcList').innerHTML = '<li class="empty">데이터를 불러오지 못했어요. 잠시 후 다시 열어 주세요.</li>';
        $('wfList').innerHTML = '<li class="empty">데이터를 불러오지 못했어요. 잠시 후 다시 열어 주세요.</li>';
      });
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
