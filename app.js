/* ==========================================================================
   台灣糧價與公糧收購 — 互動分析 (app.js)
   Expects verified data constants declared inline in index.html:
   DATA, CROP_VER, COUNTY_FE, ERA, LADDER, WR2, WCB, ITS, ROBUST
   ========================================================================== */

(() => {
  'use strict';

  /* ---------- Palette (Strictly Colorblind-Safe: No Red/Green Contrast) ---------- */
  const PAL = {
    blue: '#1b5e9e',
    accent: '#1d6fd1',
    red: '#b83b2a',
    teal: '#0e6b6b',
    amber: '#b38600',
    gold: '#c89b3c',
    purple: '#6c3b88',
    slate: '#2b3a48',
    muted: '#5c5852',
    stone: '#9e978b',
    sky: '#8db4dc',
    ink: '#1b232a',
    grid: 'rgba(27, 35, 42, 0.08)',
    zeroLine: 'rgba(184, 59, 42, 0.65)',
  };

  const VARIETY_COLORS = ['#1b5e9e', '#c95b16', '#b38600', '#6c3b88', '#0e6b6b'];

  /* ---------- Configure Chart.js Global Defaults ---------- */
  const HAS_CHART = typeof Chart !== 'undefined';
  if (HAS_CHART) {
    Chart.defaults.font.family = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
    Chart.defaults.color = '#3a434b';
    Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(20, 35, 46, 0.94)';
    Chart.defaults.plugins.tooltip.titleFont = { size: 12.5, weight: '600' };
    Chart.defaults.plugins.tooltip.bodyFont = { size: 12 };
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 8;
  }

  /* ---------- Unit System & Formatting Helpers ---------- */
  let UMODE = 'kg';
  const UL = () => (UMODE === 'kg' ? '元／公斤' : '元／百公斤');
  const du = (v) => (v == null ? null : UMODE === 'kg' ? v : v * 100);
  const DP = () => (UMODE === 'kg' ? 2 : 0);
  const fu = (v, dp) =>
    v == null
      ? '—'
      : du(v).toLocaleString(undefined, {
          minimumFractionDigits: dp ?? DP(),
          maximumFractionDigits: dp ?? DP(),
        });
  const fraw = (v, dp) =>
    v == null
      ? '—'
      : v.toLocaleString(undefined, {
          minimumFractionDigits: dp ?? 0,
          maximumFractionDigits: dp ?? 0,
        });
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const rocYear = (y) => `${y} (${y + 1911})`;
  const avg = (arr) => {
    const valid = arr.filter((v) => v != null && Number.isFinite(v));
    return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
  };
  const sgSpan = (v) =>
    `<span class="${v > 0 ? 'val-pos' : 'val-neg'}">${v > 0 ? '+' : ''}${v.toFixed(3)}</span>`;
  const subTxt = (t) => `<div class="val-sub">${t}</div>`;

  /* ---------- Statistical Utilities ---------- */
  const C_JAP = DATA.cols.indexOf('稻穀_稉種(蓬萊)');
  const YEARS = DATA.years;
  const monthly = DATA.monthly;
  const colIdx = (pre, ret) => DATA.cols.indexOf(pre + ret);

  const harvestMk = (y) =>
    avg(monthly.filter((d) => d.y === y && d.m >= 6 && d.m <= 8).map((d) => d.v[C_JAP]));

  const corr = (a, b) => {
    const n = a.length;
    const ma = a.reduce((x, y) => x + y, 0) / n;
    const mb = b.reduce((x, y) => x + y, 0) / n;
    let c = 0;
    let va = 0;
    let vb = 0;
    for (let i = 0; i < n; i++) {
      const da = a[i] - ma;
      const db = b[i] - mb;
      c += da * db;
      va += da * da;
      vb += db * db;
    }
    return c / Math.sqrt(va * vb);
  };

  const diff = (a) => a.slice(1).map((v, i) => v - a[i]);

  // Fisher z 轉換的 95% 信賴區間
  const ciR = (r, n) => {
    if (n < 4) return null;
    const z = 0.5 * Math.log((1 + r) / (1 - r));
    const se = 1.96 / Math.sqrt(n - 3);
    const inv = (t) => (Math.exp(2 * t) - 1) / (Math.exp(2 * t) + 1);
    return [inv(z - se), inv(z + se)];
  };
  const ciTxt = (r, n) => {
    const c = ciR(r, n);
    return c ? `[${c[0].toFixed(2)}, ${c[1].toFixed(2)}]` : '—';
  };

  // 平均秩次處理同分（Spearman ρ）
  const ranks = (a) => {
    const idx = a.map((_, i) => i).sort((i, j) => a[i] - a[j]);
    const r = [];
    for (let i = 0; i < idx.length; ) {
      let j = i;
      while (j + 1 < idx.length && a[idx[j + 1]] === a[idx[i]]) j++;
      const m = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k]] = m;
      i = j + 1;
    }
    return r;
  };
  const spear = (a, b) => corr(ranks(a), ranks(b));

  // t 分布雙尾臨界值（df ≤ 30 查表；df > 30 用 Cornish–Fisher 修正）
  const T95 = [
    0, 12.7062, 4.3027, 3.1824, 2.7764, 2.5706, 2.4469, 2.3646, 2.306, 2.2622, 2.2281,
    2.201, 2.1788, 2.1604, 2.1448, 2.1314, 2.1199, 2.1098, 2.1009, 2.093, 2.086, 2.0796,
    2.0739, 2.0687, 2.0639, 2.0595, 2.0555, 2.0518, 2.0484, 2.0452, 2.0423,
  ];
  const normQ = (p) => {
    const t = Math.sqrt(-2 * Math.log(p));
    return (
      t -
      (2.515517 + 0.802853 * t + 0.010328 * t * t) /
        (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3)
    );
  };
  const tCrit = (df, p = 0.05) => {
    if (!Number.isFinite(df) || df <= 0) return 1.96;
    if (df <= 30 && p === 0.05) return T95[Math.round(df)];
    const z = normQ(p / 2);
    return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
  };

  // 依縣市群數重算 honest t(G-1) 95% 信賴區間
  const clusterCI = (m, G) => {
    const h = tCrit(G - 1) * m.se;
    m.lo = m.b - h;
    m.hi = m.b + h;
  };
  LADDER.forEach((x) => clusterCI(x, COUNTY_FE.counties.length));
  ERA.eras.forEach((x) =>
    clusterCI(x.m, x.m.n === 414 ? COUNTY_FE.counties.length : ERA.counties)
  );

  // 期作面板（1 期 6–8 月、2 期 11–12 月）
  const WIN = { 1: [6, 7, 8], 2: [11, 12] };
  const seasonMk = (y, per) => {
    const v = monthly
      .filter((d) => d.y === y && WIN[per].includes(d.m) && d.v[C_JAP] != null && Number.isFinite(d.v[C_JAP]))
      .map((d) => d.v[C_JAP]);
    return v.length === WIN[per].length ? avg(v) : null;
  };
  const seasonPanel = (y0, y1) => {
    const out = [];
    DATA.gov
      .filter((g) => g.y >= y0 && g.y <= y1)
      .forEach((g) => {
        const po = DATA.periodOfficial.find((r) => r.y === g.y);
        if (!po) return;
        [1, 2].forEach((per) => {
          const mk = seasonMk(g.y, per);
          if (mk == null) return;
          const pre = per === 1 ? 'p1_' : 'p2_';
          out.push({
            y: g.y,
            per,
            mk,
            gap: g.guid + DATA.sub - mk,
            sgap: g.surp + DATA.sub - mk,
            planAsst: po[pre + 'plan_asst'],
            surplus: po[pre + 'surplus'],
            total: po[pre + 'plan_asst'] + po[pre + 'surplus'],
          });
        });
      });
    return out;
  };

  /* ---------- 資料截止日（單一來源：DATA.asOf） ---------- */
  $$('[data-asof-date]').forEach((el) => (el.textContent = DATA.asOf.date));
  $$('[data-asof-range]').forEach((el) => (el.textContent = DATA.asOf.y115Range));

  /* ---------- Chart Management & Graceful Fallback ---------- */
  const charts = {};
  function mk(id, cfg) {
    const canvas = $('#' + id);
    if (!canvas) return;
    if (!HAS_CHART) {
      const box = canvas.parentElement;
      if (box && !box.querySelector('.chartbox-fallback')) {
        canvas.style.display = 'none';
        const fb = document.createElement('div');
        fb.className = 'chartbox-fallback';
        fb.textContent = '圖表程式庫（Chart.js）未載入，暫以文字與下方數據表呈現。';
        box.appendChild(fb);
      }
      return;
    }
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart(canvas, cfg);
  }

  /* ---------- Export Chart as Crisp PNG ---------- */
  function exportChartPNG(canvasId) {
    const canvas = $('#' + canvasId);
    if (!canvas || !charts[canvasId]) return;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);
    const a = document.createElement('a');
    a.download = `rice-price-tw_${canvasId}_${UMODE}.png`;
    a.href = out.toDataURL('image/png');
    a.click();
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-export]');
    if (!btn) return;
    exportChartPNG(btn.dataset.export);
  });

  /* ---------- Shared Chart.js Plugins ---------- */
  const BARLABELS = {
    id: 'barLabels',
    afterDatasetsDraw(chart, _args, opts) {
      const c = opts || {};
      const { ctx } = chart;
      const dsIdx = c.dataset == null ? 0 : c.dataset;
      const data = chart.data.datasets[dsIdx].data;
      const tot = data.reduce((a, v) => a + (v || 0), 0);
      const fmt = c.fmt || ((v) => fraw(v, 2) + ' 公噸');
      ctx.save();
      ctx.font = 'bold 12px "Noto Sans TC", "PingFang TC", sans-serif';
      chart.getDatasetMeta(dsIdx).data.forEach((b, i) => {
        const v = data[i];
        if (v == null) return;
        const txt = fmt(v);
        ctx.fillStyle = PAL.ink;
        if ((c.axis || 'y') === 'y') {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(txt, b.x, b.y - 7);
          if (c.pct) {
            ctx.font = '11px "Noto Sans TC", "PingFang TC", sans-serif';
            ctx.fillStyle = PAL.muted;
            ctx.fillText(((v / tot) * 100).toFixed(c.pct) + '%', b.x, b.y - 23);
            ctx.font = 'bold 12px "Noto Sans TC", "PingFang TC", sans-serif';
          }
        } else {
          ctx.textBaseline = 'middle';
          const w = ctx.measureText(txt).width;
          if (b.x + 10 + w > chart.chartArea.right) {
            ctx.textAlign = 'right';
            ctx.fillText(txt, b.x - 8, b.y);
          } else {
            ctx.textAlign = 'left';
            ctx.fillText(txt, b.x + 8, b.y);
          }
        }
      });
      ctx.restore();
    },
  };

  const labelPlacer = (ctx, font) => {
    const used = [];
    const pts = [];
    ctx.font = font;
    const hitLbl = (r) =>
      used.some((q) => r.x1 < q.x2 + 2 && q.x1 < r.x2 + 2 && r.y1 < q.y2 + 2 && q.y1 < r.y2 + 2);
    const hitPt = (r, skip) =>
      pts.some(
        (p, i) =>
          i !== skip &&
          p.x + p.r > r.x1 - 2 &&
          p.x - p.r < r.x2 + 2 &&
          p.y + p.r > r.y1 - 1 &&
          p.y - p.r < r.y2 + 1
      );
    return {
      addPoint(px, py, r) {
        pts.push({ x: px, y: py, r });
      },
      draw(txt, px, py, skip, area) {
        const w = ctx.measureText(txt).width;
        const h = 11.5;
        const b = area || { left: -1e6, right: 1e6, top: -1e6, bottom: 1e6 };
        const cands = [
          [0, -14],
          [0, 18],
          [0, -25],
          [11, -14],
          [-11, -14],
          [0, 29],
          [11, 18],
          [-11, 18],
        ];
        for (const [dx, dy] of cands) {
          const r = {
            x1: px + dx - w / 2,
            x2: px + dx + w / 2,
            y1: py + dy - h,
            y2: py + dy + 2,
          };
          const out = r.x1 < b.left + 2 || r.x2 > b.right - 2 || r.y1 < b.top + 1 || r.y2 > b.bottom - 1;
          if (out || hitLbl(r) || hitPt(r, skip)) continue;
          used.push(r);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(txt, px + dx, py + dy);
          return;
        }
      },
    };
  };

  const LBL3 = {
    id: 'lbl3',
    afterDatasetsDraw(chart, _args, opts) {
      const { ctx } = chart;
      ((opts || {}).items || []).forEach((it) => {
        const b = chart.getDatasetMeta((opts || {}).ds || 0).data[it.i];
        if (!b) return;
        ctx.save();
        ctx.font = 'bold 12px "Noto Sans TC", "PingFang TC", sans-serif';
        ctx.fillStyle = it.color || PAL.ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(it.t, b.x, b.y - 7);
        ctx.restore();
      });
    },
  };

  /* ==========================================================================
     1. 市價趨勢 (p-trend)
     ========================================================================== */
  const KINDS = [
    ['稻穀_', '稻穀價格'],
    ['白米躉售_', '白米躉售價格'],
    ['白米零售_', '白米零售價格'],
  ];
  $('#selKind').innerHTML = KINDS.map(([, t], i) => `<option value="${i}">${t}</option>`).join('');
  $('#selFrom').innerHTML = YEARS.map((y) => `<option value="${y}">${y} 年</option>`).join('');
  $('#selTo').innerHTML = YEARS.map(
    (y) => `<option value="${y}"${y === YEARS[YEARS.length - 1] ? ' selected' : ''}>${y} 年</option>`
  ).join('');
  $('#selFrom').value = String(YEARS[0]);

  const DEFAULT_PICKED = ['稉種(蓬萊)', '圓糯'];
  const picked = new Set(DEFAULT_PICKED);

  function renderChips() {
    const chips = $('#chips');
    chips.innerHTML = '';
    DATA.rets.forEach((r, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isOn = picked.has(r);
      btn.className = 'chip' + (isOn ? ' on' : '');
      btn.setAttribute('aria-pressed', String(isOn));
      btn.style.setProperty('--chip-color', VARIETY_COLORS[idx % 5]);
      btn.innerHTML = `<span class="chip-dot" aria-hidden="true"></span>${r}`;
      btn.addEventListener('click', () => {
        if (picked.has(r)) picked.delete(r);
        else picked.add(r);
        const nowOn = picked.has(r);
        btn.classList.toggle('on', nowOn);
        btn.setAttribute('aria-pressed', String(nowOn));
        drawTrend();
      });
      chips.appendChild(btn);
    });
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'chip-util';
    allBtn.textContent = '全選';
    allBtn.addEventListener('click', () => {
      DATA.rets.forEach((r) => picked.add(r));
      renderChips();
      drawTrend();
    });
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'chip-util';
    resetBtn.textContent = '重設預設';
    resetBtn.addEventListener('click', () => {
      picked.clear();
      DEFAULT_PICKED.forEach((r) => picked.add(r));
      renderChips();
      drawTrend();
    });
    chips.appendChild(allBtn);
    chips.appendChild(resetBtn);
  }
  renderChips();

  // Period quick-select presets
  function syncPresetButtons() {
    const f = +$('#selFrom').value;
    const t = +$('#selTo').value;
    $$('.preset-btn').forEach((b) => {
      const match = +b.dataset.from === f && +b.dataset.to === t;
      b.classList.toggle('on', match);
      b.setAttribute('aria-pressed', String(match));
    });
  }
  $$('.preset-btn').forEach((b) => {
    b.addEventListener('click', () => {
      $('#selFrom').value = b.dataset.from;
      $('#selTo').value = b.dataset.to;
      syncPresetButtons();
      drawTrend();
    });
  });

  function drawKPITrend() {
    const items = [
      ['稻穀_稉種(蓬萊)', '稻穀・稉種(蓬萊)', ''],
      ['白米躉售_稉種(蓬萊)', '白米躉售・稉種', 'kpi-teal'],
      ['白米零售_稉種(蓬萊)', '白米零售・稉種', 'kpi-amber'],
      ['稻穀_圓糯', '稻穀・圓糯', 'kpi-red'],
    ];
    const m115 = Array.from({ length: DATA.asOf.y115Months }, (_, i) => i + 1);
    const lastY = YEARS[YEARS.length - 1];
    const prevY = YEARS[YEARS.length - 2];

    $('#kpiTrend').innerHTML = items
      .map(([key, name, cls]) => {
        const idx = DATA.cols.indexOf(key);
        const av = (y, ms) =>
          avg(monthly.filter((d) => d.y === y && (!ms || ms.includes(d.m))).map((d) => d.v[idx]));
        const last = av(lastY, m115);
        const prev = av(prevY, m115);
        const ch = prev ? (last / prev - 1) * 100 : 0;
        const deltaCls = ch > 0 ? 'val-neg' : 'val-pos';
        return `<div class="kpi ${cls}">
          <div class="l"><span>${name}</span><span class="utag">${UL()}</span></div>
          <div class="v">${fu(last)}<sup>◎</sup></div>
          <div class="d ${deltaCls}">115 年 1–${DATA.asOf.y115Months} 月 vs 114 同期 ${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%</div>
          <div class="foot">◎ 115 年為年度迄今，非全年平均</div>
        </div>`;
      })
      .join('');
  }

  function drawTrend() {
    const ki = +$('#selKind').value;
    const pre = KINDS[ki][0];
    let from = +$('#selFrom').value;
    let to = +$('#selTo').value;
    if (from > to) {
      to = from;
      $('#selTo').value = String(to);
    }
    syncPresetButtons();

    const sub = monthly.filter((d) => d.y >= from && d.y <= to);
    const labels = sub.map((d) => `${d.y}/${String(d.m).padStart(2, '0')}`);
    const isPct = $('#chkPct').checked;
    const showMean = $('#chkMean').checked;

    $('#chkMean').disabled = isPct;
    $('#lblMean').classList.toggle('dim', isPct);
    $('#meanHint').textContent = isPct ? '（指數化模式下不顯示）' : '';

    const msg = $('#trendMsg');
    if (!picked.size) {
      msg.textContent = '請至少點選一個稻種以顯示走勢。';
      msg.style.display = 'block';
    } else {
      msg.style.display = 'none';
    }

    const base = {};
    DATA.rets.forEach((r) => {
      const v = monthly.filter((d) => d.y === 112).map((d) => d.v[colIdx(pre, r)]);
      base[r] = avg(v);
    });
    const short = { 稻穀_: '稻穀', 白米躉售_: '躉售', 白米零售_: '零售' }[pre];

    const ds = [];
    DATA.rets
      .filter((r) => picked.has(r))
      .forEach((r) => {
        const i = DATA.rets.indexOf(r);
        const col = VARIETY_COLORS[i % 5];
        const raw = sub.map((d) => d.v[colIdx(pre, r)]);
        const data = isPct
          ? raw.map((v) => (v != null && base[r] ? +((v / base[r]) * 100).toFixed(2) : null))
          : raw.map((v) => du(v));
        ds.push({
          label: isPct ? `${r} (${short})` : r,
          data,
          borderColor: col,
          backgroundColor: col,
          borderWidth: 2.4,
          pointRadius: 0,
          pointHitRadius: 14,
          tension: 0.22,
          spanGaps: true,
        });
        if (showMean && !isPct) {
          const mean = avg(raw);
          ds.push({
            label: `${r} 期間平均`,
            data: labels.map(() => du(mean)),
            borderColor: col,
            borderDash: [6, 5],
            borderWidth: 1.3,
            pointRadius: 0,
            pointHitRadius: 0,
          });
        }
      });

    mk('cTrend', {
      type: 'line',
      data: { labels, datasets: ds },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            callbacks: {
              label: (c) =>
                ` ${c.dataset.label}: ${isPct ? (+c.parsed.y).toFixed(2) + '%' : fraw(+c.parsed.y, DP())}`,
            },
          },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 20, font: { size: 11 } }, grid: { display: false } },
          y: {
            title: { display: true, text: isPct ? '指數（112 年＝100）' : UL(), font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
    });
  }

  ['#selKind', '#selFrom', '#selTo'].forEach((s) => $(s).addEventListener('change', drawTrend));
  $('#chkPct').addEventListener('change', drawTrend);
  $('#chkMean').addEventListener('change', drawTrend);

  function drawAnnual() {
    const cols = DATA.cols;
    const ys = YEARS.slice(-7);
    const lastY = YEARS[YEARS.length - 1];
    const body = ys
      .map((y) => {
        const vals = cols.map((_, i) => avg(monthly.filter((d) => d.y === y).map((d) => d.v[i])));
        const part = y === lastY;
        return `<tr${part ? ' class="row-highlight"' : ''}>
          <td><b>${rocYear(y)}</b>${part ? '<span class="tag-ytd">◎年迄</span>' : ''}</td>
          ${vals.map((v) => `<td>${fu(v)}</td>`).join('')}
        </tr>`;
      })
      .join('');
    const head = `<thead><tr><th>年別</th>${cols
      .map((c) => `<th>${c.split('_')[0].replace('白米', '')}<br>${c.split('_')[1]}</th>`)
      .join('')}</tr></thead>`;
    $('#tAnnual').innerHTML =
      head +
      '<tbody>' +
      body +
      '</tbody>' +
      `<tfoot><tr><td colspan="${cols.length + 1}">
        計算方式：年度值 ＝ 該年各月全國月平均之<b>簡單平均</b>（未以交易量加權；官方未提供逐月交易量）。
        ◎ 115 年僅 1–${DATA.asOf.y115Months} 月，為<b>年度迄今值</b>，不可與其他年度的全年值直接並列比較。
      </td></tr></tfoot>`;
  }

  /* ==========================================================================
     2. 公糧 vs 市價 (p-policy)
     ========================================================================== */
  function drawPolicy() {
    const sub = $('#cfgSub').checked ? DATA.sub : 0;
    const NM = (t) => (sub ? `${t}收購含補助名目價` : `${t}收購公告價`);
    $('#polMode').textContent = sub ? '含補助名目價' : '公告價';
    const gy = DATA.gov;
    const labels = gy.map((d) => d.y);

    const ds = [
      {
        label: '市場稻穀價（稉種）',
        data: gy.map((d) => du(d.mk)),
        borderColor: PAL.slate,
        backgroundColor: PAL.slate,
        borderWidth: 2.8,
        pointRadius: 3.5,
        tension: 0.15,
      },
      {
        label: `${NM('計畫')}（${fu(26 + sub)}）`,
        data: gy.map((d) => du(d.plan + sub)),
        borderColor: PAL.blue,
        backgroundColor: PAL.blue,
        borderDash: [7, 5],
        borderWidth: 2.2,
        pointRadius: 0,
      },
      {
        label: `${NM('輔導')}（${fu(23 + sub)}／${fu(24.5 + sub)}）`,
        data: gy.map((d) => du(d.guid + sub)),
        borderColor: PAL.teal,
        backgroundColor: PAL.teal,
        borderDash: [4, 3],
        borderWidth: 2.2,
        pointRadius: 0,
      },
      {
        label: `${NM('餘糧')}（${fu(21.6 + sub)}）`,
        data: gy.map((d) => du(d.surp + sub)),
        borderColor: PAL.amber,
        backgroundColor: PAL.amber,
        borderDash: [2, 3],
        borderWidth: 2.1,
        pointRadius: 0,
      },
    ];

    if ($('#cfgArea').checked) {
      ds.push({
        label: '_planFillBand',
        data: gy.map((d) => du(d.plan + sub)),
        borderColor: 'transparent',
        borderWidth: 0,
        pointRadius: 0,
        pointHitRadius: 0,
        fill: { target: 0, above: 'rgba(27, 94, 158, 0.13)', below: 'transparent' },
      });
    }

    const lo = UMODE === 'kg' ? 17 : 1700;
    const hi = UMODE === 'kg' ? 30 : 3000;
    mk('cPolicy', {
      type: 'line',
      data: { labels, datasets: ds },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              font: { size: 11.5 },
              filter: (item) => item.text !== '_planFillBand',
            },
          },
          tooltip: {
            filter: (item) => item.dataset.label !== '_planFillBand',
            callbacks: { label: (c) => ` ${c.dataset.label}: ${fraw(+c.parsed.y, DP())}` },
          },
        },
        scales: {
          y: {
            suggestedMin: lo,
            suggestedMax: hi,
            title: { display: true, text: UL(), font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
          x: { ticks: { font: { size: 11 } }, grid: { display: false } },
        },
      },
    });

    // 價差圖：公糧價 − 市價
    const gapDs = [
      { label: '計畫價差', v: gy.map((d) => d.plan + sub - d.mk), c: PAL.blue },
      { label: '輔導價差', v: gy.map((d) => d.guid + sub - d.mk), c: PAL.teal },
      { label: '餘糧價差', v: gy.map((d) => d.surp + sub - d.mk), c: PAL.amber },
    ];
    mk('cPolicyGap', {
      type: 'line',
      data: {
        labels,
        datasets: gapDs.map((d) => ({
          label: d.label,
          data: d.v.map((v) => du(v)),
          borderColor: d.c,
          backgroundColor: d.c,
          borderWidth: 2.4,
          pointRadius: 3.2,
          tension: 0.15,
        })),
      },
      plugins: [
        {
          id: 'zeroLine',
          afterDatasetsDraw(c) {
            const { ctx, scales } = c;
            const y = scales.y.getPixelForValue(0);
            ctx.save();
            ctx.strokeStyle = PAL.zeroLine;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(scales.x.left, y);
            ctx.lineTo(scales.x.right, y);
            ctx.stroke();
            ctx.fillStyle = PAL.red;
            ctx.font = 'bold 11px "Noto Sans TC", "PingFang TC", sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText('0 ＝ 公糧價與市價相等', scales.x.left + 6, y - 6);
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            callbacks: {
              label: (c) => ` ${c.dataset.label}: ${c.parsed.y >= 0 ? '+' : ''}${fraw(+c.parsed.y, DP())}`,
            },
          },
        },
        scales: {
          y: {
            title: {
              display: true,
              text: `${sub ? '公糧含補助名目價' : '公糧公告價'} − 市價（${UL()}）`,
              font: { size: 11.5 },
            },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
          x: { ticks: { font: { size: 11 } }, grid: { display: false } },
        },
      },
    });

    const last = gy[gy.length - 1];
    const fmtG = (v) => `${v >= 0 ? '+' : ''}${fu(v)}`;
    const crossNeg = (v) => {
      for (let i = 1; i < v.length; i++) if (v[i - 1] >= 0 && v[i] < 0) return gy[i].y;
      return null;
    };
    const crossTxt = (v) => {
      const yr = crossNeg(v);
      if (yr != null) return `${yr} 年`;
      return v.every((x) => x < 0) ? '全程為負' : '從未翻負';
    };
    const pg = crossNeg(gapDs[0].v);
    const xg = crossNeg(gapDs[1].v);
    const sg = crossNeg(gapDs[2].v);
    $('#policyNote').innerHTML = `115 年市價 <b>${fu(last.mk)}</b>：計畫價差 <b>${fmtG(last.plan + sub - last.mk)}</b>、
      輔導 <b>${fmtG(last.guid + sub - last.mk)}</b>、餘糧 <b>${fmtG(last.surp + sub - last.mk)}</b>。
      <br><b>交叉年（價差由正翻負）：</b>計畫 ${crossTxt(gapDs[0].v)}、
      輔導 <b>${crossTxt(gapDs[1].v)}</b>、餘糧 ${crossTxt(gapDs[2].v)}。
      ${
        sg != null && xg != null && pg == null
          ? `這兩個轉折年就是「公糧划不划算」的分水嶺 —— 餘糧早在 ${sg} 年就翻負，輔導則到 ${xg} 年才被市價追上。`
          : ''
      }
      市價與各級距的相對位置會隨是否納入補助而不同；本站僅呈現名目價差，不據此判定政策調整的單一原因。`;
  }
  $('#cfgSub').addEventListener('change', drawPolicy);
  $('#cfgArea').addEventListener('change', drawPolicy);

  function drawPolicyTable() {
    const gy = DATA.gov;
    const s = DATA.sub;
    const head = `<thead>
      <tr>
        <th>年別</th><th>市場稻穀價<br>（年均）</th><th>收穫期市價<br>（6–8 月）</th>
        <th>計畫價</th><th>輔導價</th><th>餘糧價</th><th>輔導含補助名目價</th>
        <th>輔導價差</th><th>稻作總產量<br>(公噸)</th><th>公糧收購量<br>(公噸)</th><th>收購占比</th>
      </tr>
      <tr class="subhead">
        <th colspan="8" style="text-align:center">↑ 價格欄單位：${UL()}</th>
        <th colspan="3" style="text-align:center">↑ 數量欄單位：公噸／％</th>
      </tr>
    </thead>`;
    const body = gy
      .map((d) => {
        const g = d.guid + s - d.mk;
        const part = d.y === YEARS[YEARS.length - 1];
        return `<tr${part ? ' class="row-highlight"' : ''}>
          <td><b>${rocYear(d.y)}</b>${part ? '<span class="tag-ytd">◎年迄</span>' : ''}</td>
          <td>${fu(d.mk)}</td><td>${fu(harvestMk(d.y))}</td>
          <td>${fu(d.plan)}</td><td>${fu(d.guid)}</td><td>${fu(d.surp)}</td>
          <td>${fu(d.guid + s)}</td>
          <td class="${g >= 0 ? 'val-pos' : 'val-neg'}">${g >= 0 ? '+' : ''}${fu(g)}</td>
          <td>${d.prod != null ? fraw(d.prod) : '—'}</td>
          <td>${d.qty != null ? fraw(d.qty) : '—'}</td>
          <td>${d.share != null ? d.share.toFixed(2) + '%' : '—'}</td>
        </tr>`;
      })
      .join('');
    const hDiff = avg(
      DATA.gov.filter((d) => d.y >= 100 && d.y <= 113).map((d) => d.mk - harvestMk(d.y))
    );
    $('#tPolicy').innerHTML =
      head +
      '<tbody>' +
      body +
      '</tbody>' +
      `<tfoot><tr><td colspan="11">
        <b>收穫期市價通常低於年均價</b>（100–113 年平均低 ${fu(hDiff)}，14 年中 13 年如此）。<br>
        農民在收穫期決定是否繳公糧，而收穫期市價又比年均價低，故以年均價計算的價差會<b>系統性低估</b>公糧的相對吸引力；本表輔導價差仍沿用年均價以利歷年比較，判讀絕對值時請一併考慮這個方向。
      </td></tr></tfoot>`;
  }

  /* ==========================================================================
     3. 分級機制 (p-tiers)
     ========================================================================== */
  function drawQuota() {
    const Q = DATA.quotaHist;
    const R = DATA.reform114;
    $('#tQuota').innerHTML =
      `<thead>
        <tr>
          <th>期作</th><th>計畫收購</th><th>輔導收購</th><th>餘糧收購</th>
          <th>每公頃合計</th><th>輔導收購價<br>（稉種．<span>${UL()}</span>）</th>
        </tr>
        <tr class="subhead">
          <th>單位</th><th colspan="4" style="text-align:center">公斤／公頃（乾穀）</th><th>公告價</th>
        </tr>
      </thead><tbody>` +
      Q.map((q) => {
        const post = q.era === 'post';
        return `<tr${post ? ' class="row-highlight"' : ''}>
          <td><b>${q.label}</b>${post ? '<span class="tag-post">新制</span>' : ''}</td>
          <td class="${post ? 'val-pos' : ''}">${fraw(q.plan, 0)}</td>
          <td class="${post ? 'val-pos' : ''}">${fraw(q.asst, 0)}</td>
          <td class="${post ? 'val-neg' : ''}">${fraw(q.surplus, 0)}</td>
          <td><b>${fraw(q.plan + q.asst + q.surplus, 0)}</b></td>
          <td class="${post ? 'val-pos' : ''}">${fu(q.asstPrice)}</td>
        </tr>`;
      }).join('') +
      '</tbody>';

    const a = Q[0];
    const b = Q[2];
    const P113 = DATA.periodOfficial.find((r) => r.y === 113);
    const P114q = DATA.periodOfficial.find((r) => r.y === 114);
    const SUR = DATA.tiers.find((t) => t.name === '餘糧收購');
    const areaHa = (P114q.p1_plan / 3250) * 1000;
    const surCap = (b.surplus * areaHa) / 1000;
    const p1r = (R.p1.after / R.p1.before - 1) * 100;

    $('#quotaNote').innerHTML = `1 期作每公頃配額總量<b>改制前後完全相同</b>：${fraw(a.plan + a.asst + a.surplus, 0)} 公斤 ＝ ${fraw(b.plan + b.asst + b.surplus, 0)} 公斤。
      但結構反轉 —— <b>餘糧 ${fraw(a.surplus, 0)} → ${fraw(b.surplus, 0)} 公斤（−${((1 - b.surplus / a.surplus) * 100).toFixed(0)}%）</b>，
      計畫 ${fraw(a.plan, 0)} → ${fraw(b.plan, 0)}、輔導 ${fraw(a.asst, 0)} → ${fraw(b.asst, 0)}。
      餘糧收購量從 113 年 1 期 <b>${fraw(P113.p1_surplus, 0)} 公噸</b>降到 115 年 1 期 <b>${fraw(SUR.qty, 0)} 公噸</b>（同期作比較）。
      <br><br><b>配額下修是真的，但它不是「用滿了所以量少」。</b>以面積 ${fraw(areaHa, 0)} 公頃（推算法見「資料與方法」）換算，
      115 年 1 期餘糧的配額上限約 <b>${fraw(surCap, 0)} 公噸</b>，實際只收 ${fraw(SUR.qty, 0)} 公噸，<b>用掉約 ${((SUR.qty / surCap) * 100).toFixed(1)}%</b>。
      因此不能說「餘糧收購量崩跌是配額造成的」——<b>兩個數字擺在一起，配額解釋不了這個量級</b>。
      <br><br>同樣也不能只歸因於價差：115 年 1 期餘糧含補助名目價 ${fu(SUR.eff)} 低於同期市價 ${fu(DATA.tiersMarket)}（${UL()}），
      但歷史上<b>價差同為負值的 113 年，1 期餘糧仍收 ${fraw(P113.p1_surplus, 0)} 公噸</b>，價差也解釋不了 100 倍以上的落差。
      <b>本站的立場是：本站的資料能證明「配額不是約束條件」，但無法識別真正的成因</b>
      （可能是輔導配額提高後吸收了原本會走餘糧的穀、糧商競爭、或其他制度性因素，見「統計檢驗」頁的討論）。
      <br><b>114 年實證</b>：1 期作合計 ${fraw(R.p1.before, 0)} → ${fraw(R.p1.after, 0)} 公噸（${p1r.toFixed(1)}%），
      2 期作 ${fraw(R.p2.before, 0)} → ${fraw(R.p2.after, 0)} 公噸（+${((R.p2.after / R.p2.before - 1) * 100).toFixed(1)}%）——
      改制後 1 期作占比下降、2 期作上升，兩期合計仍持平。`;
  }

  function updateReformNote() {
    const R = DATA.reform114;
    $('#reformNote').innerHTML = `<b>結果與政策文宣一致，且比文宣更精確（以下皆為全年數）</b>：
      計畫收購 ${fraw(R.before.plan, 0)} → <b>${fraw(R.after.plan, 0)} 公噸（+${((R.after.plan / R.before.plan - 1) * 100).toFixed(1)}%）</b>、
      輔導 ${fraw(R.before.asst, 0)} → ${fraw(R.after.asst, 0)} 公噸（+${((R.after.asst / R.before.asst - 1) * 100).toFixed(1)}%）、
      餘糧 ${fraw(R.before.surplus, 0)} → <b>僅 ${fraw(R.after.surplus, 0)} 公噸（−${((1 - R.after.surplus / R.before.surplus) * 100).toFixed(1)}%）</b>，
      但<b>全年合計 ${fraw(R.before.total, 0)} → ${fraw(R.after.total, 0)} 公噸（−${((1 - R.after.total / R.before.total) * 100).toFixed(1)}%）</b>。<br>
      <b>這正是「總量不變、配額重分配」的直接實證</b>：總量幾乎沒動（合計 −${((1 - R.after.total / R.before.total) * 100).toFixed(1)}%），
      但結構整個換位 —— <b>計畫＋輔導由 ${fraw(R.before.plan + R.before.asst, 0)} 增為 ${fraw(R.after.plan + R.after.asst, 0)} 公噸（+${(((R.after.plan + R.after.asst) / (R.before.plan + R.before.asst) - 1) * 100).toFixed(1)}%）</b>，
      而最低價的餘糧由 ${fraw(R.before.surplus, 0)} 掉到 ${fraw(R.after.surplus, 0)} 公噸。
      <br><br><b>本站先前用「餘糧價差 ${fu(DATA.tiers[2].eff - DATA.tiersMarket)}（${UL()}）」單獨解釋餘糧崩跌，那是不完整的</b>；
      但反過來說「配額砍了 87% 所以量歸零」也<b>同樣不成立</b> ——
      115 年 1 期餘糧實際只用掉配額上限的 2.4%（見下方「115 年 1 期分級實證」），配額並沒有被用滿。
      <br><br>114 年改制同時動了三件事：餘糧配額 3,000→400、輔導配額 1,200→2,550、輔導價 23→24.5。
      <b>本站的資料無法把這三者分開</b>；目前可以確定的是「總量不變、結構反轉」，
      以及「餘糧的消失不是因為它的配額被用滿」。其餘留白。`;
  }

  function drawReform() {
    const R = DATA.reform114;
    mk('cReform', {
      type: 'bar',
      data: {
        labels: ['計畫收購', '輔導收購', '餘糧收購'],
        datasets: [
          {
            label: `${R.before.y} 年（改制前）`,
            data: [R.before.plan, R.before.asst, R.before.surplus],
            backgroundColor: PAL.stone,
            borderRadius: 4,
          },
          {
            label: `${R.after.y} 年（改制後）`,
            data: [R.after.plan, R.after.asst, R.after.surplus],
            backgroundColor: PAL.blue,
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}：${fraw(c.parsed.y, 0)} 公噸` } },
          barLabels: { axis: 'y', dataset: 1, fmt: (v) => fraw(v, 0) },
        },
        scales: {
          y: {
            type: 'logarithmic',
            min: 100,
            title: { display: true, text: '收購量（公噸，對數刻度）', font: { size: 11 } },
            ticks: { font: { size: 10.5 } },
            grid: { color: PAL.grid },
          },
          x: { ticks: { font: { size: 12 } }, grid: { display: false } },
        },
      },
      plugins: [BARLABELS],
    });

    $('#tReform').innerHTML =
      `<thead><tr><th>項目</th><th>113 年（改制前）</th><th>114 年（改制第一年）</th><th>變化</th></tr></thead><tbody>` +
      [
        ['計畫收購', R.before.plan, R.after.plan, false],
        ['輔導收購', R.before.asst, R.after.asst, false],
        ['餘糧收購', R.before.surplus, R.after.surplus, false],
        ['年合計', R.before.total, R.after.total, true],
      ]
        .map(
          ([k, a, b, isTot]) => `<tr${isTot ? ' class="row-total"' : ''}>
            <td><b>${k}</b></td><td>${fraw(a, 0)}</td><td>${fraw(b, 0)}</td>
            <td class="${b >= a ? 'val-pos' : 'val-neg'}">${b >= a ? '+' : ''}${((b / a - 1) * 100).toFixed(1)}%</td>
          </tr>`
        )
        .join('') +
      '</tbody>';

    updateReformNote();

    // 支出估算＝Σ 級距收購量 ×（稉種公告價 ＋ 2 元補助）；以 113 年官方支出校準
    const pay = (r, guid) =>
      ((26 + DATA.sub) * r.plan + (guid + DATA.sub) * r.asst + (21.6 + DATA.sub) * r.surplus) / 1e5;
    const avgP = (r, guid) =>
      (26 * r.plan + guid * r.asst + 21.6 * r.surplus) / (r.plan + r.asst + r.surplus);
    const c113 = pay(R.before, 23);
    const c114 = pay(R.after, 24.5);
    const off113 = DATA.tab33.find((t) => t.y === 113).cost;
    $('#reformPolicy').innerHTML = `<b class="tag">政策意涵</b>改制的<b>財政成本</b>在於單價：以公告價加權，每公斤平均收購價由
      <b>${avgP(R.before, 23).toFixed(2)}</b> 升到 <b>${avgP(R.after, 24.5).toFixed(2)} 元</b>（+${((avgP(R.after, 24.5) / avgP(R.before, 23) - 1) * 100).toFixed(1)}%）。
      在總量略降的情況下，估算收購支出（含 2 元補助）由 ${c113.toFixed(1)} 億元增至 <b>${c114.toFixed(1)} 億元</b>（+${(c114 - c113).toFixed(1)} 億）。
      同樣方法估 113 年得 ${c113.toFixed(1)} 億，官方實際為 ${off113.toFixed(2)} 億，兩者幾乎一致；114 年官方支出尚未公布。
      也就是說，<b>收的量差不多，但政府多付了錢</b>，多付的部分流向原本會走餘糧、現在改走計畫與輔導的稻穀。
      評估改制成效時，應把這筆增支和它要達成的目標（穩定農民收入）放在一起檢視。
      另外，收購總量沒變，日後要經援外、軍糧、加工或飼料用米去化的數量也不會變；但每公斤的進貨成本變高了，尤其最後轉作飼料用米（每公斤約 7–8 元）的部分，<b>每噸去化損失會跟著擴大</b>。本站沒有去化資料，無法估算這部分。（以稉種價計；秈糯每公斤少 1 元、占比不到 2%，影響很小。）`;
  }

  function drawTiers() {
    const T = DATA.tiers;
    const mkt = DATA.tiersMarket;
    const weak = T.filter((t) => t.eff <= mkt);
    const tot = T.reduce((a, z) => a + z.qty, 0);
    const P114 = DATA.periodOfficial.find((r) => r.y === 114);
    const areaHa = (P114.p1_plan / 3250) * 1000;
    const capT = (t) => (t.quota * areaHa) / 1000;
    const usePct = (t) => (t.qty / capT(t)) * 100;
    const tierCols = [PAL.blue, PAL.teal, PAL.amber];

    mk('cTier', {
      type: 'bar',
      data: {
        labels: T.map((t) => t.name),
        datasets: [
          {
            label: '配額上限（＝每公頃配額 × 面積）',
            data: T.map(capT),
            backgroundColor: 'rgba(158, 151, 139, 0.38)',
            borderColor: 'rgba(158, 151, 139, 0.65)',
            borderWidth: 1,
            borderRadius: 4,
          },
          {
            label: '實際收購量',
            data: T.map((t) => t.qty),
            backgroundColor: tierCols,
            borderRadius: 4,
          },
        ],
      },
      plugins: [LBL3],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          lbl3: {
            ds: 1,
            items: T.map((t, i) => ({ i, t: `${usePct(t).toFixed(1)}%`, color: tierCols[i] })),
          },
          tooltip: {
            callbacks: {
              label: (c) =>
                c.datasetIndex === 0
                  ? ` 配額上限 ${fraw(c.parsed.y, 0)} 公噸`
                  : ` 實際 ${fraw(c.parsed.y, 2)} 公噸（配額使用率 ${usePct(T[c.dataIndex]).toFixed(1)}%）`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            suggestedMax: 222000,
            title: { display: true, text: '公噸（稻穀量）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
          x: { ticks: { font: { size: 12 } }, grid: { display: false } },
        },
      },
    });

    const pctTxt = T.map((t) => `${t.name} ${usePct(t).toFixed(1)}%`).join('、');
    $('#tierNote').innerHTML = `115 年第 1 期收購期間（5–8 月）稉種平均市價 <b>${fu(mkt)}</b>。含補助名目價低於市價的級距：<b>${weak.length ? weak.map((t) => t.name).join('、') : '無'}</b>
      ${weak.length ? `—— 其中 ${weak[0].name}僅 <b>${fraw(weak[0].qty, 2)} 公噸</b>（占 ${((weak[0].qty / tot) * 100).toFixed(2)}%）。` : ''}
      <br><b>但「量少」不等於「配額用滿」</b>：以面積 <b>${fraw(areaHa, 0)} 公頃</b>（推算法見「資料與方法」）換算，餘糧的配額上限約 <b>${fraw(capT(T[2]), 0)} 公噸</b>，
      實際只收 ${fraw(T[2].qty, 2)} 公噸，<b>用掉配額的 ${usePct(T[2]).toFixed(1)}%</b>；反觀計畫級距用掉 ${usePct(T[0]).toFixed(1)}%、輔導 ${usePct(T[1]).toFixed(1)}%。
      上圖的灰色＝配額上限、彩色＝實際收購量，<b>餘糧那一組的彩色幾乎看不到，就是 2.4% 的樣子</b>；長條上方的百分比即配額使用率（${pctTxt}）。
      也就是說，<b>114 年改制後真正頂到配額附近的是計畫與輔導，餘糧的配額反而極度寬鬆</b>。
      各級距收購量同時受到配額、依序繳交（由計畫往餘糧依序收購）、產量與品質條件影響，
      <b>不能把級距間的數量差單獨解讀為價格反應</b>，也不能解讀為配額已達上限。`;

    $('#tTier').innerHTML =
      `<thead>
        <tr>
          <th>級距</th><th>公告價</th><th>烘乾補助</th><th>含補助名目價</th><th>市價</th>
          <th>價差</th><th>每公頃配額<br>(公斤)</th><th>配額上限<br>(公噸)</th>
          <th>收購量（公噸）</th><th>配額使用率</th><th>占比</th>
        </tr>
        <tr class="subhead">
          <th colspan="7" style="text-align:center">↑ 價格欄單位：${UL()}</th>
          <th colspan="3" style="text-align:center">↑ 數量欄單位：公噸／％</th>
          <th style="text-align:center">↑ 上限＝配額×面積</th>
        </tr>
      </thead><tbody>` +
      T.map((t) => {
        const g = t.eff - mkt;
        const pct = usePct(t);
        return `<tr>
          <td><b>${t.name}</b></td><td>${fu(t.base)}</td><td>+${fu(DATA.sub)}</td>
          <td>${fu(t.eff)}</td><td>${fu(mkt)}</td>
          <td class="${g >= 0 ? 'val-pos' : 'val-neg'}">${g >= 0 ? '+' : ''}${fu(g)}</td>
          <td>${fraw(t.quota)}</td><td>${fraw(capT(t), 0)}</td><td>${fraw(t.qty, 2)}</td>
          <td class="${pct >= 80 ? 'val-neg' : 'val-muted'}" style="font-weight:700">${pct.toFixed(1)}%</td>
          <td>${((t.qty / tot) * 100).toFixed(2)}%</td>
        </tr>`;
      }).join('') +
      `<tr class="row-total">
        <td>合計</td><td colspan="6"></td>
        <td>${fraw(T.reduce((a, z) => a + capT(z), 0), 0)}</td>
        <td>${fraw(tot, 2)}</td><td>—</td><td>100%</td>
      </tr></tbody>`;
  }

  function drawPeriod() {
    const P = DATA.periodOfficial.filter((r) => r.y >= 110);
    const cur = DATA.currentP1;
    const lbs = P.map((r) => `${r.y} 年`).concat(['115 年 1 期']);
    const d1 = P.map((r) => r.p1_plan_asst).concat([cur.v]);
    const d2 = P.map((r) => r.p2_plan_asst).concat([null]);

    mk('cPeriod', {
      type: 'bar',
      data: {
        labels: lbs,
        datasets: [
          {
            label: '1 期作（計畫+輔導；金＝115 現行期作）',
            data: d1,
            backgroundColor: lbs.map((_, i) => (i === lbs.length - 1 ? PAL.gold : PAL.blue)),
            borderRadius: 4,
          },
          {
            label: '2 期作（計畫+輔導）',
            data: d2,
            backgroundColor: PAL.sky,
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}：${fraw(c.parsed.y, 0)} 公噸` } },
          barLabels: { axis: 'y', fmt: (v) => (v >= 1000 ? Math.round(v / 1000) + 'k' : fraw(v, 0)) },
        },
        scales: {
          x: { stacked: true, ticks: { font: { size: 11 } }, grid: { display: false } },
          y: {
            stacked: true,
            beginAtZero: true,
            title: { display: true, text: '收購量（公噸，計畫+輔導）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
      plugins: [BARLABELS],
    });

    const r113 = P.find((r) => r.y === 113);
    const r114 = P.find((r) => r.y === 114);
    $('#tPeriod').innerHTML =
      `<thead>
        <tr>
          <th>年</th><th colspan="3" style="text-align:center">1 期作（公噸）</th>
          <th colspan="3" style="text-align:center">2 期作（公噸）</th><th>年合計</th>
        </tr>
        <tr class="subhead">
          <th></th><th>計畫</th><th>輔導</th><th>餘糧</th><th>計畫</th><th>輔導</th><th>餘糧</th><th></th>
        </tr>
      </thead><tbody>` +
      P.map((r) => {
        const p1 = r.p1_plan + r.p1_asst + r.p1_surplus;
        return `<tr>
          <td><b>${r.y}</b></td>
          <td>${fraw(r.p1_plan, 0)}</td><td>${fraw(r.p1_asst, 0)}</td><td>${fraw(r.p1_surplus, 0)}</td>
          <td>${fraw(r.p2_plan, 0)}</td><td>${fraw(r.p2_asst, 0)}</td><td>${fraw(r.p2_surplus, 0)}</td>
          <td><b>${fraw(r.total, 0)}</b>${subTxt(`1 期 ${((p1 / r.total) * 100).toFixed(1)}%`)}</td>
        </tr>`;
      }).join('') +
      `<tr class="row-highlight">
        <td><b>115</b><span class="tag-ytd">1 期</span></td>
        ${DATA.tiers.map((t) => `<td>${fraw(t.qty, 0)}</td>`).join('')}
        <td colspan="3" class="val-muted" style="text-align:center">進行中（至 115/12/20）</td>
        <td><b>—</b></td>
      </tr></tbody>`;

    const g = (r) => r.p1_plan_asst;
    $('#perNote').innerHTML = `<b>同期作對同期作：</b>115 年 1 期（單一期作，計畫+輔導）<b>${fraw(cur.v, 0)} 公噸</b>，
      對 114 年 1 期 ${fraw(g(r114), 0)} 公噸為 <b>+${((cur.v / g(r114) - 1) * 100).toFixed(1)}%</b>，
      對 113 年 1 期 ${fraw(g(r113), 0)} 公噸為 <b>+${((cur.v / g(r113) - 1) * 100).toFixed(1)}%</b>。<br>
      <b>台灣公糧收購極度集中在一期作</b>：114 年 1 期占全年 <b>${(((r114.p1_plan + r114.p1_asst + r114.p1_surplus) / r114.total) * 100).toFixed(1)}%</b>
      （113 年 ${(((r113.p1_plan + r113.p1_asst + r113.p1_surplus) / r113.total) * 100).toFixed(1)}%）。
      這也是為什麼「115 年 1 期 ≈ 114 年全年」一點都不奇怪 —— 1 期本來就幾乎等於全年，
      先前的「比全年」寫法雖然結論方向相同，但<b>框架不精確</b>，已改用同期比較。<br>
      這個增量能直接對應到制度：114 年 1 期起配額<b>重分配</b>（總量不變），餘糧 3,000→400 公斤/公頃，
      移到計畫（2,000→3,250）與輔導（1,200→2,550），而計畫／輔導的價差仍為正。
      <b>但這是「與制度方向一致」，不是本站證明了因果</b> —— 同一年也伴隨輔導價格調升與天候變動，本站在資料範圍內無法分離。`;
  }

  function drawT33() {
    const T = DATA.tab33;
    mk('cT33', {
      type: 'bar',
      data: {
        labels: T.map((t) => `${t.y}`),
        datasets: [
          { label: '計畫收購', data: T.map((t) => t.plan), backgroundColor: PAL.blue },
          { label: '輔導收購', data: T.map((t) => t.asst), backgroundColor: PAL.teal },
          { label: '餘糧收購', data: T.map((t) => t.surplus), backgroundColor: PAL.gold },
          { label: '災害穀', data: T.map((t) => t.disaster), backgroundColor: PAL.red },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            callbacks: {
              label: (c) => ` ${c.dataset.label}: ${fraw(c.parsed.y, 0)} 公噸`,
              footer: (items) =>
                '合計 ' + fraw(items.reduce((a, i) => a + i.parsed.y, 0), 0) + ' 公噸',
            },
          },
        },
        scales: {
          x: { stacked: true, ticks: { font: { size: 11 } }, grid: { display: false } },
          y: {
            stacked: true,
            beginAtZero: true,
            title: { display: true, text: '收購量（公噸）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
    });

    $('#tT33').innerHTML =
      `<thead>
        <tr>
          <th>年</th><th>計畫收購</th><th>輔導收購</th><th>餘糧收購</th><th>災害穀</th>
          <th>小計</th><th>計畫+輔導</th><th>收購支出<br>(億元)</th>
        </tr>
        <tr class="subhead">
          <th colspan="7" style="text-align:center">↑ 數量單位：公噸（稻穀量）</th>
          <th style="text-align:center">↑ 含烘乾包裝堆疊費</th>
        </tr>
      </thead><tbody>` +
      T.map(
        (t) => `<tr${t.src === 'agrstat' ? ' class="row-highlight"' : ''}>
          <td><b>${t.y}</b>${t.src === 'agrstat' ? '<span class="tag-post">CI03</span>' : ''}</td>
          <td>${fraw(t.plan, 0)}</td><td>${fraw(t.asst, 0)}</td>
          <td>${fraw(t.surplus, 0)}</td><td>${t.disaster == null ? '—' : fraw(t.disaster, 0)}</td>
          <td>${fraw(t.sub, 0)}</td><td><b>${fraw(t.fullPlanAsst, 0)}</b></td>
          <td title="億元">${t.cost == null ? '—' : fraw(t.cost, 2)}</td>
        </tr>`
      ).join('') +
      '</tbody>';

    const T113 = T.find((t) => t.y === 113);
    const T114 = T.find((t) => t.y === 114);
    const peak = T.reduce((a, z) => (z.surplus > a.surplus ? z : a));
    const low = T.reduce((a, z) => (z.surplus < a.surplus ? z : a));
    $('#t33Note').innerHTML = `餘糧收購是<b>最敏感的一級</b>：107–109 年市價低迷時飆到 ${fraw(peak.surplus, 0)} 公噸（${peak.y} 年），
      113 年只剩 ${fraw(T113.surplus, 0)} 公噸（最低是 ${low.y} 年的 ${fraw(low.surplus, 0)} 公噸）。
      計畫＋輔導則相對穩定在 20–31 萬公噸 —— <b>起落主要發生在餘糧這一級</b>。
      收購支出欄位單位為億元（資料已換算完成）。立法院同份報告載明 100–113 年平均每年約 111.01 億元。<br>
      <b>114 年（標亮列）</b>：計畫 ${fraw(T113.plan, 0)} → <b>${fraw(T114.plan, 0)} 公噸</b>、餘糧 ${fraw(T113.surplus, 0)} → <b>${fraw(T114.surplus, 0)} 公噸</b>，全年合計 <b>${fraw(DATA.reform114.before.total, 0)} → ${fraw(DATA.reform114.after.total, 0)} 公噸（${((DATA.reform114.after.total / DATA.reform114.before.total - 1) * 100).toFixed(1)}%）</b> ——
      <b>總量確實不變，但結構整個翻過來</b>。114 年取自農業統計資料查詢 CI03（災害穀、支出該查詢項未列）。`;
  }

  function drawCropVer() {
    const V = CROP_VER;
    const n = V.periods.length;
    const jap = V.total.s[0];
    const rest = 100 - jap;
    $('#cropVerNote').innerHTML = `<b>公糧收購實質上是一項「稉稻政策」。</b>把 <b>${n} 個通過 ±1% 對帳的期作</b>（99–113 年）全部加總，
      <b>稉稻（蓬萊）占 ${jap.toFixed(2)}%</b>，其餘四類作物合計僅 ${rest.toFixed(2)}%（軟秈 ${V.total.s[1].toFixed(2)}%、硬秈 ${V.total.s[2].toFixed(2)}%、秈糯 ${V.total.s[3].toFixed(2)}%、稉糯 ${V.total.s[4].toFixed(3)}%）。
      這解釋了<b>為何本站全站的市價一律採「稉種（蓬萊）」</b>：它不是方便，而是對應了收購量的絕大多數。
      也因為如此，<b>「依作物別檢驗價格敏感度」在現有資料下不可行</b> —— 非稉稻只占 ${rest.toFixed(1)}% 的量、且在縣市 × 期作的格子上極度稀疏，
      任何迴歸結果都會被少數幾格的小噸數主導，本站因此<b>不做該項檢定</b>，而非做了不報。`;

    const hdr =
      '<thead><tr><th>年期</th>' +
      V.crops.map((c) => `<th>${c}</th>`).join('') +
      '<th>期作合計（公噸）</th></tr></thead><tbody>';
    $('#tCropVer').innerHTML =
      hdr +
      V.periods
        .map(
          (r) =>
            `<tr><td>${r.y} 年 ${r.p} 期</td>` +
            r.s.map((v) => `<td>${v >= 0.005 ? v.toFixed(2) + '%' : '—'}</td>`).join('') +
            `<td>${fraw(r.t, 0)}</td></tr>`
        )
        .join('') +
      `<tr class="row-total"><td>合計</td>` +
      V.total.s.map((v) => `<td>${v >= 0.005 ? v.toFixed(2) + '%' : '—'}</td>`).join('') +
      `<td>${fraw(V.total.t, 0)}</td></tr></tbody>`;
  }

  function drawCrop() {
    const C = DATA.cropMix.slice().sort((a, b) => b.qty - a.qty);
    const totC = C.reduce((a, z) => a + z.qty, 0);
    mk('cCrop', {
      type: 'bar',
      data: {
        labels: C.map((c) => c.crop),
        datasets: [
          {
            label: '收購量（公噸）',
            data: C.map((c) => c.qty),
            backgroundColor: C.map((c) => (c.qty > 0 ? PAL.blue : PAL.red)),
            borderRadius: 5,
          },
        ],
      },
      plugins: [
        {
          id: 'zeroTag',
          afterDatasetsDraw(c) {
            const { ctx } = c;
            ctx.save();
            ctx.font = '11px "Noto Sans TC", "PingFang TC", sans-serif';
            ctx.textAlign = 'left';
            C.forEach((d, i) => {
              if (d.qty > 0) return;
              const b = c.getDatasetMeta(0).data[i];
              ctx.fillStyle = PAL.red;
              ctx.beginPath();
              ctx.arc(b.x + 8, b.y, 3.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillText('0（對數軸無法顯示）', b.x + 16, b.y + 4);
            });
            ctx.restore();
          },
        },
      ],
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (c) => ` ${fraw(c.parsed.x, 1)} 公噸（占 ${((c.parsed.x / totC) * 100).toFixed(3)}%）`,
            },
          },
        },
        scales: {
          x: {
            type: 'logarithmic',
            min: 1,
            max: 500000,
            beginAtZero: false,
            title: {
              display: true,
              text: '收購量（公噸，對數刻度；後四類合計為稉稻的 1.2%，0 無法顯示）',
              font: { size: 11.5 },
            },
            ticks: { font: { size: 10.5 }, callback: (v) => (v >= 1000 ? v / 1000 + 'k' : v) },
            grid: { color: PAL.grid },
          },
          y: { ticks: { font: { size: 11.5 } }, grid: { display: false } },
        },
      },
    });

    $('#tCrop').innerHTML =
      `<thead><tr><th>作物（品種）</th><th>收購量（公噸）</th><th>占比</th></tr></thead><tbody>` +
      C.map(
        (c) => `<tr>
          <td><b>${c.crop}</b></td><td>${fraw(c.qty, 1)}</td>
          <td class="${c.qty > 0 ? 'val-pos' : 'val-neg'}">${c.share}%</td>
        </tr>`
      ).join('') +
      '</tbody>';

    $('#cropNote').innerHTML = `<b>在本作物別資料集中，113 年第 1 期秈糯及稉糯的記錄值均為 0 公噸。</b>
      但因該資料集年度合計與其他官方統計不完全一致，此結果僅表示該資料集未記錄糯稻收購量，不宜推論全體公糧系統絕對沒有糯稻繳交。
      <b>該資料集記錄的收購量 98.8% 來自稉稻（蓬萊）</b>；此結構與價差方向一致，但不能據此認定價差是唯一原因。`;
  }

  function drawVariety() {
    const V = DATA.variety;
    const YS = DATA.varYears;
    const labels = YS.map((y) => String(y));
    mk('cVar', {
      type: 'line',
      data: {
        labels,
        datasets: V.map((v, i) => ({
          label: `${v.ret}（公糧${v.govName}）`,
          data: YS.map((y) => du(v.gap[String(y)])),
          borderColor: VARIETY_COLORS[i % 5],
          backgroundColor: VARIETY_COLORS[i % 5],
          borderWidth: 2.3,
          pointRadius: 3.5,
          tension: 0.2,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            callbacks: {
              label: (c) => ` ${c.dataset.label}: ${c.parsed.y >= 0 ? '+' : ''}${fraw(+c.parsed.y, DP())}`,
            },
          },
        },
        scales: {
          x: { ticks: { font: { size: 11 } }, grid: { display: false } },
          y: {
            title: { display: true, text: `公糧含補助名目價 − 市價（${UL()}）`, font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: {
              color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid),
              lineWidth: (ctx) => (ctx.tick.value === 0 ? 1.8 : 1),
            },
          },
        },
      },
    });

    const y0 = YS[YS.length - 1];
    const head =
      `<thead><tr><th>市場品種</th><th>對應公糧價格別</th><th>公告價</th><th>含補助名目價</th>` +
      YS.map((y) => `<th>${y} 市價</th><th>${y} 價差</th>`).join('') +
      `</tr><tr class="subhead"><th colspan="4" style="text-align:center">↑ 單位：${UL()}</th>` +
      `<th colspan="${YS.length * 2}" style="text-align:center">↑ 市價與價差單位：${UL()}</th></tr></thead>`;

    $('#tVar').innerHTML =
      head +
      '<tbody>' +
      V.map(
        (v) =>
          `<tr><td><b>${v.ret}</b></td><td>${v.govName}</td><td>${fu(v.base)}</td><td>${fu(v.eff)}</td>` +
          YS.map((y) => {
            const g = v.gap[String(y)];
            return `<td>${fu(v.mk[String(y)])}</td>
              <td class="${g >= 0 ? 'val-pos' : 'val-neg'}">${g >= 0 ? '+' : ''}${fu(g)}</td>`;
          }).join('') +
          '</tr>'
      ).join('') +
      '</tbody>';

    const neg = V.filter((v) => v.gap[String(y0)] < 0).map((v) => v.ret);
    const pos = V.filter((v) => v.gap[String(y0)] >= 0).map((v) => v.ret);
    $('#varNote').innerHTML = `115 年：<b>${pos.join('、')}</b> 的公糧含補助名目價仍高於市價（繳公糧略有利）；
      <b>${neg.join('、')}</b> 已被市價超越（價差 ${V.filter((v) => v.gap[String(y0)] < 0)
        .map((v) => fu(v.gap[String(y0)]))
        .join('、')}）——
      糯稻自 113 年起就翻負。而<b>所有品種的市價都高於餘糧含補助名目價</b>。方向與 115 年 1 期餘糧僅收 ${fraw(DATA.tiers[2].qty, 0)} 公噸一致，但收購量同時受配額與依序繳交影響，不能單以此判定原因。`;
  }

  /* ==========================================================================
     4. 統計檢驗 (p-stats)
     ========================================================================== */
  function drawScatter({ unitOnly = false } = {}) {
    const all = DATA.gov.filter(
      (d) => d.y <= 113 && d.qty != null && d.share != null && d.prod != null
    );
    const G = all.filter((d) => d.y >= 100);
    const PO = (y) => DATA.periodOfficial.find((r) => r.y === y);
    const V = {
      mk: (d) => d.mk,
      qty: (d) => d.qty,
      share: (d) => d.share,
      prod: (d) => d.prod,
      gap: (d) => d.guid + DATA.sub - d.mk,
      sgap: (d) => d.surp + DATA.sub - d.mk,
      sqty: (d) => PO(d.y).surplus,
      sgapH: (d) => d.surp + DATA.sub - harvestMk(d.y),
      s1: (d) => PO(d.y).p1_surplus,
    };
    const R = (rows, x, y) => corr(rows.map(V[x]), rows.map(V[y]));
    const DR = (rows, x, y) => corr(diff(rows.map(V[x])), diff(rows.map(V[y])));

    if (!unitOnly) {
      const rows = [
        ['市場稻穀價（年均）', '公糧收購量', 'mk', 'qty', '同一制度內為中度負相關；全樣本因 99 年舊制被低估'],
        ['市場稻穀價（年均）', '公糧收購占比', 'mk', 'share', '同上'],
        ['輔導價差（年均）', '公糧收購量', 'gap', 'qty', '水準值高，但差分後約減半 —— 部分為共同趨勢'],
        ['輔導價差（年均）', '公糧收購占比', 'gap', 'share', '占比已部分消除產量規模的影響'],
        ['稻作總產量', '公糧收購量', 'prod', 'qty', '關聯最強，但屬機械性（沒有稻穀就沒有公糧）'],
        [
          '<b>餘糧價差（年均）</b>',
          '<b>餘糧收購量</b>',
          'sgap',
          'sqty',
          '<b>級距對應</b>：差分後幾乎不衰減，是年度資料上最強的價格訊號（但縣市面板不成立，見下方結論卡）',
        ],
        ['餘糧價差（收穫期）', '1 期餘糧收購量', 'sgapH', 's1', '時點對應未提高 r；價差為負時仍有底量（見散佈圖）'],
      ];

      $('#tStats').innerHTML =
        `<thead><tr>
          <th>變數 A</th><th>變數 B</th>
          <th>r<br>99–113（n=${all.length}）</th>
          <th>r ＋ 95% CI<br>100–113（n=${G.length}）</th>
          <th>Spearman ρ<br>100–113</th>
          <th>差分 Δr<br>100–113</th>
          <th>解讀</th>
        </tr></thead><tbody>` +
        rows
          .map(([a, b, x, y, note]) => {
            const rG = R(G, x, y);
            const rD = DR(G, x, y);
            return `<tr>
              <td>${a}</td><td>${b}</td>
              <td>${sgSpan(R(all, x, y))}</td>
              <td>${sgSpan(rG)}${subTxt(ciTxt(rG, G.length))}</td>
              <td>${sgSpan(spear(G.map(V[x]), G.map(V[y])))}</td>
              <td>${sgSpan(rD)}${subTxt(ciTxt(rD, G.length - 1))}</td>
              <td class="txt-left">${note}</td>
            </tr>`;
          })
          .join('') +
        '</tbody>';

      // 控制產量：偏相關與雙變數迴歸（100–113）
      const rxy = R(G, 'gap', 'qty');
      const rxz = R(G, 'gap', 'prod');
      const ryz = R(G, 'qty', 'prod');
      const pr = (rxy - rxz * ryz) / Math.sqrt((1 - rxz ** 2) * (1 - ryz ** 2));
      const nG = G.length;
      const X = G.map((d) => [1, V.gap(d), d.prod / 1e4]);
      const Y = G.map(V.qty);
      const M = [0, 1, 2].map((i) =>
        [0, 1, 2]
          .map((j) => X.reduce((t, x) => t + x[i] * x[j], 0))
          .concat([0, 1, 2].map((j) => +(i === j)))
      );
      for (let i = 0; i < 3; i++) {
        const f = M[i][i];
        M[i] = M[i].map((v) => v / f);
        for (let k = 0; k < 3; k++) {
          if (k !== i) {
            const t = M[k][i];
            M[k] = M[k].map((v, j) => v - t * M[i][j]);
          }
        }
      }
      const Inv = M.map((r) => r.slice(3));
      const Xy = [0, 1, 2].map((i) => X.reduce((t, x, k) => t + x[i] * Y[k], 0));
      const B = Inv.map((r) => r.reduce((t, v, j) => t + v * Xy[j], 0));
      const res = Y.map((y, k) => y - X[k].reduce((t, v, j) => t + v * B[j], 0));
      const sse = res.reduce((t, e) => t + e * e, 0);
      const s2 = sse / (nG - 3);
      const myG = Y.reduce((a, b) => a + b, 0) / nG;
      const R2 = 1 - sse / Y.reduce((t, y) => t + (y - myG) ** 2, 0);
      const tv = (i) => B[i] / Math.sqrt(s2 * Inv[i][i]);
      const dfOls = nG - 3;
      const tcOls = tCrit(dfOls);
      const olsRow = G.map((d, k) => [d.y, res[k]]).filter((r) => r[1] != null);

      $('#olsNote').innerHTML = `<b>控制產量後（100–113 年，實際 n=${nG}）</b>：輔導價差 ↔ 收購量偏相關 <b>${pr >= 0 ? '+' : ''}${pr.toFixed(3)}</b>。
        雙變數迴歸「收購量 ＝ 價差 ＋ 產量」：<b>價差每多 1 元／公斤，收購量約多 ${fraw(B[1] / 1e4, 1)} 萬公噸</b>
        （t = ${tv(1).toFixed(2)}，df = ${dfOls} 的 95% 門檻為 ${tcOls.toFixed(2)} —— <b>${Math.abs(tv(1)) >= tcOls ? '達' : '未達'}顯著</b>）；
        產量每多 1 萬公噸，收購量約多 ${fraw(B[2], 0)} 公噸（t = ${tv(2).toFixed(2)}）；R² = ${R2.toFixed(2)}。
        殘差最大：${olsRow
          .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
          .slice(0, 3)
          .map(([y, e]) => `${y} 年 ${e > 0 ? '+' : '−'}${fraw(Math.abs(e) / 1e4, 1)} 萬`)
          .join('、')}。
        樣本極小，係數只宜看量級，不宜作預測。`;

      $('#kpiStats').innerHTML = [
        ['輔導價差 ↔ 收購量', R(G, 'gap', 'qty'), `差分後 ${DR(G, 'gap', 'qty').toFixed(3)}（約減半）`, ''],
        ['餘糧價差 ↔ 餘糧量', R(G, 'sgap', 'sqty'), `差分後 ${DR(G, 'sgap', 'sqty').toFixed(3)}（幾乎不衰減）`, 'kpi-amber'],
        ['價差 ↔ 收購量｜控產量', pr, `每 1 元／公斤 ≈ ${fraw(B[1] / 1e4, 1)} 萬公噸`, 'kpi-teal'],
        ['總產量 ↔ 收購量', R(G, 'prod', 'qty'), '最強，但屬機械性關聯', 'kpi-red'],
      ]
        .map(
          ([l, v, note, cls]) => `<div class="kpi ${cls}">
            <div class="l"><span>${l}</span><span class="utag">100–113</span></div>
            <div class="v ${v > 0 ? 'val-pos' : 'val-neg'}">${v > 0 ? '+' : ''}${v.toFixed(3)}</div>
            <div class="foot">${note}</div>
          </div>`
        )
        .join('');

      const surNat = R(G, 'sgap', 'sqty');
      const surNatD = DR(G, 'sgap', 'sqty');
      const surCty = COUNTY_FE.specs.find((x) => x.l.includes('餘糧')).m;
      $('#surContrast').innerHTML = `<b>同一個級距，換一種切法就翻盤 —— 這是本站最該被記住的一組對比。</b><br><br>
        <b>全國年度資料</b>（100–113 年，n = ${G.length}）：餘糧價差 ↔ 餘糧收購量 r = <b>${surNat > 0 ? '+' : ''}${surNat.toFixed(3)}</b>，
        <b>差分後仍有 ${surNatD > 0 ? '+' : ''}${surNatD.toFixed(3)}</b>（幾乎不衰減）。在本站所有變數裡，這是<b>看起來最乾淨的價格訊號</b>。<br><br>
        <b>縣市層級面板</b>（99–113 年，30 期作 × 15 縣市，n = ${surCty.n}，控制縣市與期作固定效果）：同樣的餘糧價差，
        β = <b>${surCty.b.toFixed(3)}</b>、t = <b>${surCty.t.toFixed(2)}</b> —— <b>與 0 無法區分</b>。<br><br>
        <b>怎麼解釋？</b>兩者並不矛盾，因為它們問的是<b>不同的問題</b>。全國年度資料問的是「<b>餘糧價差高的年份</b>，全國是不是收比較多」；
        縣市面板問的是「<b>同一個期作裡</b>，價差較大的縣市是不是繳比較多」。前者成立、後者不成立，最合理的讀法是：
        <b>那個關聯主要來自年度之間的共同變動</b> —— 價差、配額、天候與政策<b>在同一年一起改變</b>，因此年度資料無法把價格的作用單獨分離出來。
        一旦用期作固定效果把「那一年發生了什麼」整個吸收掉，價差就不再有額外的解釋力。<br><br>
        這也是為什麼本站不把全國層級的 r = ${surNat.toFixed(2)} 當作「價格有效」的證據：
        <b>它很可能是在度量「年份」，而不是在度量「價格」。</b>`;
    }

    // 餘糧散佈圖（單位敏感）
    const sx = G.map(V.sgapH);
    const sy = G.map(V.s1);
    const sn = sx.length;
    const smx = avg(sx);
    const smy = avg(sy);
    const sxx = sx.reduce((t, v) => t + (v - smx) ** 2, 0);
    const sb = sx.reduce((t, v, i) => t + (v - smx) * (sy[i] - smy), 0) / sxx;
    const sa = smy - sb * smx;
    const se_ = sy.map((v, i) => v - sa - sb * sx[i]);
    const ss = Math.sqrt(se_.reduce((t, e) => t + e * e, 0) / (sn - 2));
    const stud = se_.map((e, i) => e / (ss * Math.sqrt(1 - 1 / sn - (sx[i] - smx) ** 2 / sxx)));
    const OUT = G.filter((_, i) => Math.abs(stud[i]) >= 2).map((d) => d.y);
    const sp = G.map((d, i) => ({ x: du(sx[i]), y: sy[i], y2: d.y, e: se_[i], r: stud[i] }));
    const sx0 = Math.min(...sx);
    const sx1 = Math.max(...sx);

    $('#uSur').textContent = '（' + UL() + '）';
    mk('cSurplus', {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: '各年度',
            data: sp,
            backgroundColor: sp.map((p) => (OUT.includes(p.y2) ? PAL.red : PAL.accent)),
            pointRadius: 6,
            pointHoverRadius: 8,
          },
          {
            label: '迴歸線',
            type: 'line',
            data: [
              { x: du(sx0), y: sa + sb * sx0 },
              { x: du(sx1), y: sa + sb * sx1 },
            ],
            borderColor: PAL.muted,
            borderDash: [6, 4],
            borderWidth: 1.6,
            pointRadius: 0,
            pointHitRadius: 0,
            fill: false,
          },
        ],
      },
      plugins: [
        {
          id: 'yrLbl',
          afterDatasetsDraw(c) {
            const { ctx } = c;
            ctx.save();
            const P = labelPlacer(ctx, '11px "IBM Plex Mono", sans-serif');
            ctx.fillStyle = PAL.muted;
            const meta = c.getDatasetMeta(0).data;
            meta.forEach((pt, i) => P.addPoint(pt.x, pt.y, 6));
            meta.forEach((pt, i) => P.draw(String(sp[i].y2), pt.x, pt.y, i, c.chartArea));
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: (c) => c.datasetIndex === 0,
            callbacks: {
              label: (c) => [
                ` ${rocYear(c.raw.y2)}：價差 ${fraw(c.raw.x, DP())} ／ 1 期餘糧 ${fraw(c.raw.y, 0)} 公噸`,
                ` 比迴歸線${c.raw.e >= 0 ? '多' : '少'} ${fraw(Math.abs(c.raw.e), 0)} 公噸（學生化殘差 ${c.raw.r.toFixed(2)}）`,
              ],
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `餘糧含補助名目價 − 收穫期市價（${UL()}）`, font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: '1 期餘糧收購量（公噸）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
    });

    const fOut = (y) => {
      const p = sp.find((z) => z.y2 === y);
      return `<b>${y} 年</b>（價差 ${fu(V.sgapH(G.find((z) => z.y === y)))}、收 ${fraw(p.y, 0)} 公噸，比迴歸線${p.e >= 0 ? '多' : '少'} ${fraw(Math.abs(p.e) / 1e4, 1)} 萬公噸）`;
    };
    $('#surNote').innerHTML = `<b>離群年份怎麼挑</b>：先畫一條最貼合的直線（虛線），再看每年離線多遠；
      「學生化殘差」絕對值 ≥ 2（約等於偏離一般年份兩個標準差）才標紅。本期間符合的是 ${OUT.length ? OUT.map(fOut).join('、') : '無'}。
      100 年是新制第一年（公糧價剛調升 3 元），108 年則落在 107–109 年市價低迷期。
      <br>直線在價差為 0 時仍有約 <b>${fraw(sa / 1e4, 1)} 萬公噸</b>：即使繳餘糧不比賣市場划算，1 期餘糧仍有這樣的<b>底量</b>，
      可能與糧商收購意願、品質等級、交易便利或付款確定性有關，現有資料無法區分。
      <br><b>114 年起餘糧降到數百公噸，本站不宣稱知道原因。</b>配額確實在 114 年起由 3,000 降到 400 公斤/公頃，
      但 115 年 1 期實際只用掉配額上限的 2.4%（見「分級機制」頁），<b>配額並沒有被用滿</b>；
      價差則從 113 年的 ${fu(V.sgapH(G.find((z) => z.y === 113)))} 擴大到 115 年的 ${fu(DATA.tiers[2].eff - DATA.tiersMarket)}，
      但歷史上價差同為負值的年度仍有 ${fraw(V.s1(G.find((z) => z.y === 113)), 0)} 公噸。兩個候選解釋都對不上這個量級，
      <b>因此本站只把「配額不是約束條件」列為已確立的事實，成因留白</b>。`;

    // 年度散佈圖（輔導價差 vs 收購占比）
    const pts = DATA.gov
      .filter((d) => Number.isFinite(d.share) && Number.isFinite(d.mk) && Number.isFinite(d.guid))
      .map((d) => ({ x: du(d.guid + DATA.sub - d.mk), y: d.share, y2: d.y }));
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p.x, 0) / n;
    const my = pts.reduce((a, p) => a + p.y, 0) / n;
    const slope =
      pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) /
      pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const xs = pts.map((p) => p.x);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);

    mk('cScatter', {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: '各年度',
            data: pts,
            backgroundColor: PAL.accent,
            pointRadius: 6,
            pointHoverRadius: 8,
          },
          {
            label: '趨勢線',
            type: 'line',
            data: [
              { x: x0, y: my + slope * (x0 - mx) },
              { x: x1, y: my + slope * (x1 - mx) },
            ],
            borderColor: PAL.red,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            pointHitRadius: 0,
            pointStyle: 'line',
            fill: false,
          },
        ],
      },
      plugins: [
        {
          id: 'yrLblScatter',
          afterDatasetsDraw(c) {
            const { ctx } = c;
            ctx.save();
            const P = labelPlacer(ctx, '10.5px "IBM Plex Mono", sans-serif');
            ctx.fillStyle = PAL.muted;
            const meta = c.getDatasetMeta(0).data;
            meta.forEach((pt, i) => P.addPoint(pt.x, pt.y, 6));
            meta.forEach((pt, i) => P.draw(String(pts[i].y2), pt.x, pt.y, i, c.chartArea));
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            filter: (item) => item.datasetIndex === 0,
            callbacks: {
              label: (c) => ` ${rocYear(c.raw.y2)}：價差 ${fraw(c.raw.x, DP())} ／ 占比 ${c.raw.y}%`,
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `輔導收購含補助名目價 − 市價（${UL()}）`, font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
          y: {
            title: { display: true, text: '公糧收購占比（%）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
    });
  }

  function drawSeason({ unitOnly = false } = {}) {
    const P = seasonPanel(100, 113);
    const P1 = P.filter((r) => r.per === 1);
    const P2 = P.filter((r) => r.per === 2);

    if (!unitOnly) {
      const cell = (rows, x, y) => {
        const r = corr(
          rows.map((d) => d[x]),
          rows.map((d) => d[y])
        );
        return `${sgSpan(r)}${subTxt(ciTxt(r, rows.length))}`;
      };
      const rows = [
        ['輔導價差（收穫期）', '計畫＋輔導收購量', 'gap', 'planAsst', '<b>合併後 r 掉到 +0.36 且 CI 跨 0</b>；拆開才看得出來訊號幾乎只在 2 期'],
        ['餘糧價差（收穫期）', '餘糧收購量', 'sgap', 'surplus', '兩個期作都是正的，2 期尤其乾淨；但同樣的訊號在縣市面板消失'],
        ['市場稻穀價（收穫期）', '期作收購總量', 'mk', 'total', '市價越高、繳公糧越少；2 期的負向關係遠強於 1 期'],
      ];
      $('#uSeason').textContent = '100–113 年 · n=28';
      $('#tSeason').innerHTML =
        `<thead><tr>
          <th>變數 A</th><th>變數 B</th>
          <th>r ＋ 95% CI<br>全期作（n=${P.length}）</th>
          <th>僅 1 期<br>（n=${P1.length}）</th>
          <th>僅 2 期<br>（n=${P2.length}）</th>
          <th>解讀</th>
        </tr></thead><tbody>` +
        rows
          .map(
            ([a, b, x, y, note]) =>
              `<tr><td>${a}</td><td>${b}</td><td>${cell(P, x, y)}</td><td>${cell(P1, x, y)}</td><td>${cell(P2, x, y)}</td><td class="txt-left">${note}</td></tr>`
          )
          .join('') +
        '</tbody>';

      const rAll = corr(
        P.map((d) => d.gap),
        P.map((d) => d.planAsst)
      );
      const r1 = corr(
        P1.map((d) => d.gap),
        P1.map((d) => d.planAsst)
      );
      const r2 = corr(
        P2.map((d) => d.gap),
        P2.map((d) => d.planAsst)
      );
      $('#seasonNote').innerHTML = `<b>把樣本拆細之後，年度資料上的結論反而變弱了 —— 這是誠實的結果，不是失敗。</b>
        輔導價差 ↔ 計畫＋輔導收購量：全期作 r = ${rAll.toFixed(3)}，95% CI ${ciTxt(rAll, P.length)} <b>跨過 0</b>；
        拆開看，<b>1 期 r = ${r1.toFixed(3)}（幾乎無關）、2 期 r = ${r2.toFixed(3)}</b>。
        一種可能的讀法是：<b>1 期作是主產季，價差高低影響不大；2 期作量小、彈性大，農民才會看價格決定繳不繳。</b>（這只是猜測：「配額繳滿所以對價格不敏感」這個說法在下方「時代對比」中<b>沒有得到資料支持</b>。）
        年度平均把這兩種截然不同的行為混成一個數字，因此高估了 1 期作對價格的敏感度。
        注意 1 期／2 期的收購量本身差一個量級（1 期約 ${fraw(avg(P1.map((d) => d.total)) / 1e4, 1)} 萬、2 期約 ${fraw(avg(P2.map((d) => d.total)) / 1e4, 1)} 萬公噸），跨期作比較請看方向而非絕對值；
        114 年起已改制（餘糧配額大減），故本表止於 113 年。`;
    }

    const xTitle = `輔導含補助名目價 − 收穫期市價（${UL()}）`;
    const seasonFig = (id, rows, color, period) => {
      const data = rows.map((d) => ({ x: du(d.gap), y: d.total, y2: d.y, p: d.per }));
      const rVal = corr(
        rows.map((d) => d.gap),
        rows.map((d) => d.total)
      );
      mk(id, {
        type: 'scatter',
        data: {
          datasets: [
            {
              label: `${period} 期作（${period === 1 ? '6–8' : '11–12'} 月市價）`,
              data,
              backgroundColor: color,
              pointRadius: 5.5,
              pointHoverRadius: 8,
            },
          ],
        },
        plugins: [
          {
            id: 'yr' + id,
            afterDatasetsDraw(c) {
              const { ctx } = c;
              ctx.save();
              const LP = labelPlacer(ctx, '10.5px "IBM Plex Mono", sans-serif');
              ctx.fillStyle = PAL.muted;
              const meta = c.getDatasetMeta(0).data;
              meta.forEach((pt, i) => LP.addPoint(pt.x, pt.y, 5.5));
              meta.forEach((pt, i) => LP.draw(`${data[i].y2}-${data[i].p}`, pt.x, pt.y, i, c.chartArea));
              ctx.restore();
            },
          },
        ],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            title: {
              display: true,
              text: `${period} 期作　r = ${rVal.toFixed(3)}　n = ${rows.length}`,
              font: { size: 12.5, weight: '700' },
              color: PAL.ink,
            },
            tooltip: {
              callbacks: {
                label: (c) =>
                  ` ${rocYear(c.raw.y2)} 第 ${c.raw.p} 期：價差 ${fraw(c.raw.x, DP())} ／ 收購 ${fraw(c.raw.y, 0)} 公噸`,
              },
            },
          },
          scales: {
            x: {
              min: du(-1.2),
              max: du(4.2),
              title: { display: true, text: xTitle, font: { size: 11 } },
              ticks: { font: { size: 10.5 } },
              grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: '期作收購總量（公噸）', font: { size: 11 } },
              ticks: { font: { size: 10.5 } },
              grid: { color: PAL.grid },
            },
          },
        },
      });
    };
    seasonFig('cSeasonA', P1, PAL.accent, 1);
    seasonFig('cSeasonB', P2, '#c95b16', 2);
  }

  function drawDiff() {
    const G = DATA.gov.filter((d) => d.y >= 100 && d.y <= 113 && d.qty != null && d.share != null);
    const gap = G.map((d) => d.guid + DATA.sub - d.mk);
    const sh = G.map((d) => d.share);
    const dx = diff(gap);
    const dy = diff(sh);
    const yr = G.slice(1).map((d) => d.y);
    const pts = dx.map((v, i) => ({ x: du(v), y: dy[i], y2: yr[i] }));
    const r = corr(dx, dy);
    const n = pts.length;
    const mx = avg(pts.map((p) => p.x));
    const my = avg(pts.map((p) => p.y));
    const slope =
      pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) /
      pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const xs = pts.map((p) => p.x);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);

    $('#uDiff').textContent = '（' + UL() + '）';
    mk('cDiff', {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: '各年度變動',
            data: pts,
            backgroundColor: PAL.accent,
            pointRadius: 6,
            pointHoverRadius: 8,
          },
          {
            label: '趨勢線',
            type: 'line',
            data: [
              { x: x0, y: my + slope * (x0 - mx) },
              { x: x1, y: my + slope * (x1 - mx) },
            ],
            borderColor: PAL.red,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            pointHitRadius: 0,
            pointStyle: 'line',
            fill: false,
          },
        ],
      },
      plugins: [
        {
          id: 'yrLbl2',
          afterDatasetsDraw(c) {
            const { ctx } = c;
            ctx.save();
            const LP = labelPlacer(ctx, '11px "IBM Plex Mono", sans-serif');
            ctx.fillStyle = PAL.muted;
            const meta = c.getDatasetMeta(0).data;
            meta.forEach((p, i) => LP.addPoint(p.x, p.y, 6));
            meta.forEach((p, i) => LP.draw(String(pts[i].y2), p.x, p.y, i, c.chartArea));
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            filter: (item) => item.datasetIndex === 0,
            callbacks: {
              label: (c) =>
                ` ${rocYear(c.raw.y2)}：價差變動 ${fraw(c.raw.x, DP())} ／ 占比變動 ${c.raw.y.toFixed(2)} 個百分點`,
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `輔導價差的年增減（${UL()}）`, font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
          },
          y: {
            title: { display: true, text: '收購占比的年增減（百分點）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
          },
        },
      },
    });

    $('#diffNote').innerHTML = `差分後 r = <b>${r.toFixed(3)}</b>，95% CI ${ciTxt(r, n)}（n=${n}）—— <b>信賴區間跨過 0</b>。
      水準值的 r = ${corr(gap, sh).toFixed(3)} 有相當一部分來自兩者的共同趨勢；扣掉之後，價差對占比仍是正向，但已不足以在這個樣本數下被視為穩定關係。
      四個象限都有點，代表「價差變大的年度，占比未必跟著變大」。`;
  }

  function drawFE({ unitOnly = false } = {}) {
    const F = COUNTY_FE;
    if (!unitOnly) {
      const sig = (x) => {
        const df = (x.l.includes('僅 2 期') ? F.counties.length - 1 : F.counties.length) - 1;
        const t = Math.abs(x.m.t);
        return t >= tCrit(df, 0.001) ? '***' : t >= tCrit(df, 0.01) ? '**' : t >= tCrit(df, 0.05) ? '*' : '';
      };
      $('#tFE').innerHTML =
        `<thead><tr>
          <th>設定</th><th>β（每元／公斤）</th><th>群聚 SE</th><th>t</th>
          <th>R²<span style="font-weight:400">（含固定效果）</span></th><th>n</th>
          <th>說明<span style="font-weight:400">（* 5%、** 1%、*** 0.1%，門檻 t(14)／僅 2 期 t(13)）</span></th>
        </tr></thead><tbody>` +
        F.specs
          .map(
            (x) => `<tr>
              <td class="txt-left">${x.l}</td>
              <td><b>${x.m.b.toFixed(3)}${sig(x)}</b></td>
              <td>${x.m.se.toFixed(3)}</td><td>${x.m.t.toFixed(2)}</td>
              <td>${x.m.r2.toFixed(3)}</td><td>${x.m.n}</td>
              <td class="txt-left">${x.n}</td>
            </tr>`
          )
          .join('') +
        '</tbody>';

      const main = F.specs[0].m;
      const sub = F.specs[3].m;
      const su = F.specs[4].m;
      $('#feNote').innerHTML = `<b>把樣本補齊之後，先前的顯著結果消失了。本站保留這個更正，而不是留下比較好看的版本。</b>
        先前的 β = ${sub.b.toFixed(3)}（t = ${sub.t.toFixed(2)}，顯著）是在 <b>20 個期作</b>的子集上估的；
        而那 20 個期作<b>並非依任何分析上的原則挑選</b>，只是「農業資料開放平臺那份資料剛好沒有損壞的年份」。
        改用官方 CI03 的縣市別數字後，<b>30 個期作全部可用</b>（補回 ${F.added.join('、')}），
        同一個模型的 β 掉到 <b>${main.b.toFixed(3)}</b>、t = <b>${main.t.toFixed(2)}</b>，<b>已無法與 0 區分</b>。
        <br><br><b>餘糧同樣不顯著</b>（β = ${su.b.toFixed(3)}、t = ${su.t.toFixed(2)}）。本次首度取得縣市層級的餘糧收購量 —— 先前的資料集根本沒有這一欄。
        餘糧在全國年度資料上是本站<b>看起來最乾淨</b>的價格訊號，在縣市層級卻不成立；這組對比整理在下方的<b>餘糧散佈圖結論卡</b>。
        <br><br><b>穩健性檢查：換一種估計方法會不會不一樣？</b>上面的餘糧迴歸把「該期作該縣市完全沒收餘糧」的 31 筆觀測值排除在外（ln(0) 無意義），
        這 31 筆的價差平均比留下來的 383 筆低了整整 2 元／公斤，理論上可能低估價格效果。改用可以吃 0 值的 <b>PPML</b>（Poisson 虛擬最大概似法，同樣控制縣市與期作）重跑，
        加回這 31 筆後 β 從 0.182 掉到 <b>0.014</b>（t 從 0.81 掉到 <b>0.27</b>）——結論沒有反轉，反而更不顯著。
        但這不代表原本的疑慮是錯的：換成 PPML 等於換了個新問題——餘糧收購量嚴重右偏，最大的 10 筆（僅占樣本 2.4%）就佔了總噸數的四分之一，
        且集中在 107–110 年、價差本來就是正的雲林、嘉義、彰化，PPML 的加權估計等於被這幾筆巨量觀測主導，稀釋了其他縣市的訊號。
        兩種方法各有各的弱點，但都指向同一個結論：<b>本站現有資料無法穩健地把餘糧的價格效果估出來</b>。
        <br><br><b>關於上圖：</b>414 個點疊在一起時每個點都看不到，故改畫<b>密度方格</b>（等寬分箱、對數色階），
        並移除散點 —— <b>格子的位置與深淺才是訊息</b>；想知道某一格有幾筆、其中幾筆是新補回的，把游標移上去即可。
        <br><br><b>該怎麼理解這一整段？</b>公糧收購量的縣市差異，絕大部分由<b>產量規模與配額制度</b>決定；
        在控制縣市與期作之後，價差所能額外解釋的部分，<b>在本站能取得的資料範圍內並不穩健</b>。
        表上的 <b>R² = ${main.r2.toFixed(3)}</b> 幾乎全部來自<b>固定效果本身</b>（縣市與期作吸收了 89.7% 的變異）；
        價差單獨的<b>組內（within）R² 只有 ${WR2[WR2.length - 1].toFixed(3)}</b> —— 這正是「β 無法與 0 區分」的另一種呈現方式，
        請不要把 R² 讀成價差的解釋力。
        這不代表價格不重要，而是說<b>現有公開資料無法穩健地把它量出來</b>；其中一個原因是縣市市價的測量誤差本身就會把 β 壓向 0（見「資料與方法」的解讀限制）。先前三版逐步下修的係數（${LADDER.map((x) => x.b.toFixed(2)).join(' → ')}）
        正是每補一層控制或補一段樣本就縮水一次的過程。`;
    }

    const S = F.scatter;
    const x0 = Math.min(...S.map((p) => p.x));
    const x1 = Math.max(...S.map((p) => p.x));
    const NX = 20;
    const NY = 12;
    const all = S.map((p, i) => ({ x: du(p.x), y: p.y, i }));
    const xMin = Math.min(...all.map((p) => p.x));
    const xMax = Math.max(...all.map((p) => p.x));
    const yMin = Math.min(...all.map((p) => p.y));
    const yMax = Math.max(...all.map((p) => p.y));
    const cw = (xMax - xMin) / NX;
    const ch = (yMax - yMin) / NY;
    const cells = new Map();
    all.forEach((p) => {
      const ix = Math.min(NX - 1, Math.floor((p.x - xMin) / cw));
      const iy = Math.min(NY - 1, Math.floor((p.y - yMin) / ch));
      const k = ix + '-' + iy;
      if (!cells.has(k)) cells.set(k, { ix, iy, arr: [] });
      cells.get(k).arr.push(p);
    });
    const cellArr = [...cells.values()];
    const maxN = Math.max(...cellArr.map((c) => c.arr.length));
    const density = (n) =>
      `rgba(158, 116, 0, ${(0.1 + (0.68 * Math.log(1 + n)) / Math.log(1 + maxN)).toFixed(3)})`;
    const bins = cellArr.map((c) => ({
      x: xMin + (c.ix + 0.5) * cw,
      y: yMin + (c.iy + 0.5) * ch,
      w: cw * 0.5,
      h: ch * 0.5,
      n: c.arr.length,
      newCnt: c.arr.filter((p) => S[p.i]['新']).length,
    }));

    mk('cFE', {
      type: 'scatter',
      data: {
        datasets: [
          {
            type: 'scatter',
            label: '密度（方格＝等寬分箱，顏色＝格內點數，對數色階）',
            data: bins.map((b) => ({ x: b.x, y: b.y, n: b.n, w: b.w, h: b.h })),
            pointRadius: 0,
            pointHoverRadius: 10,
          },
          {
            label: `全樣本迴歸線（β = ${F.slope.toFixed(3)}，不顯著）`,
            type: 'line',
            data: [
              { x: du(x0), y: F.slope * x0 },
              { x: du(x1), y: F.slope * x1 },
            ],
            borderColor: PAL.red,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            pointHitRadius: 0,
            fill: false,
          },
        ],
      },
      plugins: [
        {
          id: 'feBins',
          beforeDatasetsDraw(c) {
            const { ctx, scales } = c;
            ctx.save();
            bins.forEach((b) => {
              const px = scales.x.getPixelForValue(b.x - b.w);
              const py = scales.y.getPixelForValue(b.y + b.h);
              const w = Math.abs(scales.x.getPixelForValue(b.x + b.w) - px);
              const h = Math.abs(scales.y.getPixelForValue(b.y - b.h) - py);
              ctx.fillStyle = density(b.n);
              ctx.fillRect(px, py, w, h);
              ctx.strokeStyle = 'rgba(92, 88, 82, 0.22)';
              ctx.lineWidth = 0.8;
              ctx.strokeRect(px, py, w, h);
            });
            ctx.font = '11px "Noto Sans TC", "PingFang TC", sans-serif';
            ctx.textAlign = 'left';
            const lx = scales.x.left + 8;
            const ly = scales.y.top + 15;
            ctx.fillStyle = PAL.muted;
            ctx.fillText(`方格內點數（0 未畫出；最深＝${maxN} 筆）`, lx, ly);
            [1, Math.round(maxN / 3), maxN].forEach((n, i) => {
              const bx0 = lx + i * 64;
              const by0 = ly + 7;
              ctx.fillStyle = density(n);
              ctx.fillRect(bx0, by0, 32, 9);
              ctx.strokeStyle = 'rgba(92, 88, 82, 0.4)';
              ctx.lineWidth = 0.8;
              ctx.strokeRect(bx0, by0, 32, 9);
              ctx.fillStyle = PAL.muted;
              ctx.fillText(String(n), bx0 + 36, by0 + 9);
            });
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'top',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              font: { size: 11.5 },
              generateLabels: () => [
                {
                  text: '密度（方格＝等寬分箱，顏色＝格內點數，對數色階）',
                  fillStyle: density(Math.max(1, Math.round(maxN / 3))),
                  strokeStyle: 'rgba(92, 88, 82, 0.5)',
                  lineWidth: 1,
                  pointStyle: 'rect',
                  index: 0,
                },
                {
                  text: `全樣本迴歸線（β = ${F.slope.toFixed(3)}，不顯著）`,
                  fillStyle: 'transparent',
                  strokeStyle: PAL.red,
                  lineWidth: 2,
                  lineDash: [6, 4],
                  pointStyle: 'line',
                  index: 1,
                },
              ],
            },
          },
          tooltip: {
            filter: (item) => item.datasetIndex === 0,
            callbacks: {
              label: (c) =>
                c.raw.n != null
                  ? ` 此格 ${c.raw.n} 筆（其中 ${bins[c.dataIndex].newCnt} 筆為本次補回）`
                  : '',
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `輔導價差的殘差（去縣市、去期作平均，${UL()}）`, font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
          },
          y: {
            title: { display: true, text: 'ln(計畫＋輔導收購占比) 的殘差', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
          },
        },
      },
    });
  }

  function drawEra({ unitOnly = false } = {}) {
    const E = ERA;
    const sig = (m) => m.lo > 0 || m.hi < 0;
    const short = (l) => (l.split('（')[0] || l).trim();
    const E3 = E.eras;

    if (!unitOnly) {
      mk('cEraCoef', {
        type: 'bar',
        data: {
          labels: E3.map((x) => short(x.l)),
          datasets: [
            {
              type: 'bar',
              label: 'β（價差係數）',
              data: E3.map((x) => x.m.b),
              backgroundColor: E3.map((x) => (sig(x.m) ? PAL.blue : PAL.red)),
              borderRadius: 4,
              barThickness: 46,
            },
            {
              type: 'scatter',
              label: '95% 信賴區間',
              data: E3.map((x, i) => ({ x: i, y: x.m.b, lo: x.m.lo, hi: x.m.hi })),
              backgroundColor: 'transparent',
              pointRadius: 0,
              pointHoverRadius: 0,
            },
          ],
        },
        plugins: [
          LBL3,
          {
            id: 'ciWhisk',
            afterDatasetsDraw(c) {
              const { ctx } = c;
              const ys = c.scales.y;
              ctx.save();
              ctx.lineWidth = 2.2;
              E3.forEach((x, i) => {
                const px = c.scales.x.getPixelForValue(i);
                const lo = ys.getPixelForValue(x.m.lo);
                const hi = ys.getPixelForValue(x.m.hi);
                ctx.strokeStyle = sig(x.m) ? PAL.blue : PAL.red;
                ctx.beginPath();
                ctx.moveTo(px, lo);
                ctx.lineTo(px, hi);
                ctx.moveTo(px - 9, lo);
                ctx.lineTo(px + 9, lo);
                ctx.moveTo(px - 9, hi);
                ctx.lineTo(px + 9, hi);
                ctx.stroke();
              });
              ctx.restore();
            },
          },
        ],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            lbl3: {
              ds: 0,
              items: E3.map((x, i) => ({
                i,
                t: x.m.b.toFixed(2) + (sig(x.m) ? '' : '（不顯著）'),
                color: sig(x.m) ? PAL.blue : PAL.red,
              })),
            },
            tooltip: {
              filter: (item) => item.datasetIndex === 0,
              callbacks: {
                title: (c) => E3[c[0].dataIndex].l,
                label: (c) => {
                  const x = E3[c.dataIndex];
                  return [
                    ` β = ${x.m.b.toFixed(3)}（t = ${x.m.t.toFixed(2)}）`,
                    ` 95% CI [${x.m.lo.toFixed(3)}, ${x.m.hi.toFixed(3)}]`,
                    ` n = ${x.m.n}｜${sig(x.m) ? '顯著' : '不顯著'}`,
                    ` ${x.d}`,
                  ];
                },
              },
            },
          },
          scales: {
            x: { grid: { display: false }, ticks: { font: { size: 11 } } },
            y: {
              beginAtZero: true,
              suggestedMax: 0.86,
              title: { display: true, text: 'β（每元／公斤）', font: { size: 11 } },
              ticks: { font: { size: 10.5 } },
              grid: { color: PAL.grid },
            },
          },
        },
      });

      $('#tEra').innerHTML =
        `<thead><tr>
          <th>樣本</th><th>期作</th><th>β（每元／公斤）</th><th>95% CI</th>
          <th>t</th><th>bootstrap p</th><th>n</th><th>顯著</th>
        </tr></thead><tbody>` +
        E.eras
          .map(
            (x, i) => `<tr>
              <td class="txt-left">${x.l}</td><td>${x.d}</td><td><b>${x.m.b.toFixed(3)}</b></td>
              <td>[${x.m.lo.toFixed(3)}, ${x.m.hi.toFixed(3)}]</td><td>${x.m.t.toFixed(2)}</td>
              <td>${[WCB.old, WCB.new, WCB.pooled][i].toFixed(3)}</td><td>${x.m.n}</td>
              <td class="${sig(x.m) ? 'val-pos' : 'val-neg'}">${sig(x.m) ? '是' : '否'}</td>
            </tr>`
          )
          .join('') +
        '</tbody>';

      const a = E.eras[0].m;
      const b = E.eras[1].m;
      const it = E.inter;
      const d0 = E.desc[0].m;
      const d1 = E.desc[1].m;
      $('#eraNote').innerHTML = `<b>同一個模型，換一段年代就完全不同。</b>
        舊制（88、90–98 年；<b>89 年官方資料從缺</b>）β = <b>${a.b.toFixed(3)}</b>、t = ${a.t.toFixed(2)}，<b>顯著</b>；
        新制（99–113 年）β = <b>${b.b.toFixed(3)}</b>、t = ${b.t.toFixed(2)}，<b>不顯著</b>。
        把兩段放進同一個迴歸並允許各縣市在制度斷點前後有不同基線（縣市 × 時期固定效果），
        交互作用項（新制 − 舊制）= <b>−${Math.abs(it.dx).toFixed(3)}</b>（t = <b>−${Math.abs(it.dxt).toFixed(2)}</b>）—— <b>兩期差異在統計上成立</b>。
        但要注意強度：縣市群只有 16 個，改用 wild cluster bootstrap 重新檢定，交互作用 p = <b>${WCB.inter.toFixed(3)}</b>、舊制 β 的 p = <b>${WCB.old.toFixed(3)}</b>，
        <b>仍在 5% 水準成立，但遠不如 t 值暗示的那麼確定</b> —— 舊制的顯著主要由少數縣市撐起（見下圖琥珀色高槓桿點）。
        <br><br><b>為什麼要允許基線改變？</b>因為 99 年 12 月正好發生<b>縣市改制</b>（北縣改新北、中縣市與南縣市合併等），
        改制前後的「同一個縣市」並不是同一個統計單位。若強制共用一組縣市固定效果，交互作用會掉到 t = −1.17（不顯著）——
        本站採用較保守的前者。
        <br><br><b>機制沒有被識別出來，所以不編。</b>最直覺的猜測是「新制公糧價拉高後人人繳好繳滿，配額變成唯一的約束，價格就不再有作用」。
        <b>這個猜測被資料否證了</b>：兩期的收購占比中位數（${d0.shMed}% vs ${d1.shMed}%）與變異係數（${d0.cv} vs ${d1.cv}）幾乎一樣，
        新制並沒有出現「頂到天花板」的現象。價差分布確實往正值移動（以不含 2 元補助之公告價差計，中位數 ${d0.gapMed} → ${d1.gapMed}，價差為負的比例 ${d0.negPct}% → ${d1.negPct}%；若加計 2 元補助則為 +1.99 → +2.37、20.6% → 9.4%，常數項差異由期作固定效果吸收、不影響 β 估計），
        但這不足以解釋敏感度整個消失。<b>本站只陳述這個事實，不提供因果解釋。</b>
        <br><br><b>對既有結論的影響：</b>本站的主題是<b>現行制度</b>，對應的就是 99 年以後那一段 —— 該段的結論（價格效果不穩健）<b>維持不變</b>。
        但「把樣本拉長就會顯著」這件事本身是重要的警訊：<b>這個係數對估計視窗極度敏感</b>（0.05 ／ 0.23 ／ 0.50 取決於用哪一段），
        因此任何單一數字都不該被當成可外推的彈性值。合併樣本的 β = ${E.eras[2].m.b.toFixed(3)} 雖然顯著，
        但它只是兩個不同機制的加權平均，<b>本站不採用</b>。`;
    }

    // 殘差散佈圖（單位敏感）
    const fit = (pts, sl) => {
      const xs = pts.map((p) => p.x);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      return [
        { x: du(x0), y: sl * x0 },
        { x: du(x1), y: sl * x1 },
      ];
    };
    const SE = E.scatter.e;
    const SL = E.scatter.l;
    mk('cEra', {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: `${short(E.eras[0].l)}（β = ${E.eras[0].m.b.toFixed(2)}）`,
            data: SE.map((p) => ({ x: du(p.x), y: p.y })),
            backgroundColor: 'rgba(201, 91, 22, 0.44)',
            pointRadius: 3,
            pointHoverRadius: 6,
          },
          {
            label: `${short(E.eras[1].l)}（β = ${E.eras[1].m.b.toFixed(2)}）`,
            data: SL.map((p) => ({ x: du(p.x), y: p.y })),
            backgroundColor: 'rgba(29, 111, 209, 0.38)',
            pointRadius: 3,
            pointHoverRadius: 6,
          },
          {
            label: '舊制迴歸線',
            type: 'line',
            data: fit(SE, E.slopes.e),
            borderColor: '#c95b16',
            borderWidth: 2.5,
            pointRadius: 0,
            pointHitRadius: 0,
            fill: false,
          },
          {
            label: '新制迴歸線',
            type: 'line',
            data: fit(SL, E.slopes.l),
            borderColor: PAL.blue,
            borderWidth: 2.5,
            borderDash: [6, 4],
            pointRadius: 0,
            pointHitRadius: 0,
            fill: false,
          },
        ],
      },
      plugins: [
        {
          id: 'sdBand',
          beforeDatasetsDraw(c) {
            const { ctx, scales } = c;
            const sd = (arr) => Math.sqrt(arr.reduce((t, v) => t + v * v, 0) / arr.length);
            const sE = sd(SE.map((p) => p.y));
            const sL = sd(SL.map((p) => p.y));
            ctx.save();
            ctx.setLineDash([3, 4]);
            [
              [sE, 'rgba(201, 91, 22, 0.45)'],
              [sL, 'rgba(27, 94, 158, 0.45)'],
            ].forEach(([s, col]) => {
              ctx.strokeStyle = col;
              ctx.lineWidth = 1.2;
              [s, -s].forEach((v) => {
                const y = scales.y.getPixelForValue(v);
                ctx.beginPath();
                ctx.moveTo(scales.x.left, y);
                ctx.lineTo(scales.x.right, y);
                ctx.stroke();
              });
            });
            ctx.restore();
          },
        },
        {
          id: 'levMark',
          afterDatasetsDraw(c) {
            const { ctx } = c;
            ctx.save();
            ctx.strokeStyle = '#8a6500';
            ctx.lineWidth = 1.6;
            c.getDatasetMeta(0).data.forEach((pt, i) => {
              if (Math.abs(SE[i].x) <= 1.0) return;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 6.5, 0, Math.PI * 2);
              ctx.stroke();
            });
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } },
          tooltip: {
            filter: (item) => item.datasetIndex < 2,
            callbacks: {
              label: (c) => ` 價差殘差 ${fraw(c.parsed.x, DP())}／ln(占比) 殘差 ${c.parsed.y.toFixed(2)}`,
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `輔導價差的殘差（去縣市、去期作平均，${UL()}）`, font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid) },
          },
          y: {
            title: { display: true, text: 'ln(收購占比) 的殘差（虛線＝該世代的 ±1 SD）', font: { size: 11 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
    });
  }

  function drawLadder() {
    const L = LADDER;
    const sigOf = (x) => x.lo > 0 || x.hi < 0;
    const COL = (x) => (sigOf(x) ? PAL.blue : PAL.red);
    const WHISK = {
      id: 'whisk',
      afterDatasetsDraw(c) {
        const { ctx } = c;
        const xs = c.scales.x;
        const ys = c.scales.y;
        ctx.save();
        L.forEach((x, i) => {
          const px = xs.getPixelForValue(i);
          const lo = ys.getPixelForValue(x.lo);
          const hi = ys.getPixelForValue(x.hi);
          ctx.strokeStyle = COL(x);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px, lo);
          ctx.lineTo(px, hi);
          ctx.moveTo(px - 7, lo);
          ctx.lineTo(px + 7, lo);
          ctx.moveTo(px - 7, hi);
          ctx.lineTo(px + 7, hi);
          ctx.stroke();
        });
        ctx.restore();
      },
    };
    const LADDER_SHORT = [
      ['①', '只有價差'],
      ['②', '＋縣市FE'],
      ['③', '＋期作FE'],
      ['④', '＋除以產量'],
      ['⑤', '＋補齊樣本'],
    ];
    mk('cLadder', {
      type: 'line',
      data: {
        labels: LADDER_SHORT,
        datasets: [
          {
            label: 'β（價差係數）',
            data: L.map((x) => x.b),
            showLine: true,
            borderColor: 'rgba(92, 88, 82, 0.45)',
            borderWidth: 1.6,
            borderDash: [5, 4],
            fill: false,
            pointBackgroundColor: L.map(COL),
            pointBorderColor: L.map(COL),
            pointRadius: 7,
            pointHoverRadius: 9,
          },
        ],
      },
      plugins: [WHISK],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 6 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (c) => L[c[0].dataIndex].l,
              label: (c) => {
                const x = L[c.dataIndex];
                return [
                  ` β = ${x.b.toFixed(3)}（SE ${x.se.toFixed(3)}，t = ${x.t.toFixed(2)}）`,
                  ` 95% CI [${x.lo.toFixed(3)}, ${x.hi.toFixed(3)}]`,
                  ` n = ${x.n}｜${sigOf(x) ? '顯著' : '不顯著'}`,
                  ` ${x.d}`,
                ];
              },
            },
          },
        },
        scales: {
          x: { ticks: { font: { size: 11 }, maxRotation: 0, autoSkip: false }, grid: { display: false } },
          y: {
            title: { display: true, text: 'β：價差每 1 元／公斤對應的收購變動（對數）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: {
              color: (ctx) => (ctx.tick.value === 0 ? PAL.zeroLine : PAL.grid),
              lineWidth: (ctx) => (ctx.tick.value === 0 ? 2 : 1),
            },
          },
        },
      },
    });

    $('#tLadder').innerHTML =
      `<thead><tr>
        <th>步驟</th><th>這一步改了什麼</th><th>β（每元／公斤）</th><th>95% CI</th>
        <th>t</th><th>n</th><th>組內 R²<span style="font-weight:400">（價差單獨）</span></th><th>還顯著嗎</th>
      </tr></thead><tbody>` +
      L.map(
        (x, i) => `<tr>
          <td class="txt-left"><b>${x.l}</b></td><td class="txt-left">${x.d}</td>
          <td><b>${x.b.toFixed(3)}</b></td><td>[${x.lo.toFixed(3)}, ${x.hi.toFixed(3)}]</td>
          <td>${x.t.toFixed(2)}</td><td>${x.n}</td><td>${WR2[i].toFixed(3)}</td>
          <td class="${sigOf(x) ? 'val-pos' : 'val-neg'}">${sigOf(x) ? '是' : '否'}</td>
        </tr>`
      ).join('') +
      '</tbody>';

    const a = L[0];
    const e = L[L.length - 1];
    const drop = (1 - e.b / a.b) * 100;
    $('#ladderNote').innerHTML = `從 <b>${a.b.toFixed(3)}</b> 到 <b>${e.b.toFixed(3)}</b>，<b>縮水 ${drop.toFixed(0)}%</b>，而且每一次縮水都能歸因到一個具體的動作：
      <b>②</b> 拿掉縣市之間的固定差異（−${(((a.b - L[1].b) / a.b) * 100).toFixed(0)}%）、
      <b>③</b> 拿掉全國性的年度衝擊（−${(((L[1].b - L[2].b) / a.b) * 100).toFixed(0)}%）、
      <b>④</b> 拿掉產量規模（−${(((L[2].b - L[3].b) / a.b) * 100).toFixed(0)}%）、
      <b>⑤</b> 把被第三方資料損壞而排除的 10 個期作補回來（−${(((L[3].b - L[4].b) / a.b) * 100).toFixed(0)}%）。
      <br><br>前四步是<b>控制得更乾淨</b>，第五步是<b>樣本更完整</b> —— 兩者性質不同，但方向一致：
      <b>原始的 ${a.b.toFixed(2)} 裡，絕大部分不是價格的作用</b>，而是縣市規模、年度共同衝擊與產量。
      到第 ⑤ 步，95% 信賴區間已包含 0（${e.lo.toFixed(3)} ～ ${e.hi.toFixed(3)}），因此本站<b>不宣稱量到了價格效果</b>。
      <br><br><b>表上的「組內 R²」才是價差自己的解釋力</b>（＝拿掉固定效果後，價差單獨能解釋的變異比例）：
      從第 ① 步的 ${WR2[0].toFixed(3)} 一路掉到第 ⑤ 步的 <b>${WR2[WR2.length - 1].toFixed(3)}</b> —— 在完整樣本裡，價差對縣市×期作之間的收購占比差異<b>幾乎沒有解釋力</b>。
      這與本頁另一張表的「R² = 0.897」並不矛盾：那個 R² 是<b>固定效果</b>的功勞（見「縣市面板」）。
      <br><br><b>另外請注意樣本組成：</b>第 ①–④ 步的 n = 278，而不是「20 期作 × 15 縣市」的 300 ——
      這 20 個期作裡有 22 格（宜蘭縣 11 格、高雄市 9 格等）在原資料中本來就沒有對應的收購或產量紀錄，因此該子集<b>並非平衡面板</b>；
      第 ⑤ 步補齊後的 414 筆才是完整格位。這也是本站不採用 ①–④ 步係數的另一個理由。
      <br><br><b>這張圖也是一個提醒：</b>如果只做到第 ① 步就停手，會得到一個看起來很漂亮、而且統計上高度顯著（t = ${a.t.toFixed(2)}）的結論。
      多數縮水並非來自更好的統計技巧，而是來自<b>把該控制的控制掉、把該用的資料用完</b>。`;
  }

  function drawITS() {
    const I = ITS;
    const M = I.main[0];
    const c = M.coef;
    const K = 100;
    const fit = (y, p) =>
      c[0] + c[1] * (p === 2) + c[2] * (y - K) + (y >= K) * (c[3] + c[4] * (y - K));
    const seg = (p, y0, y1) => [y0, y1].map((y) => ({ x: y + (p - 1) * 0.5, y: fit(y, p) }));
    const pt = (p) => I.pts.filter((d) => d.p === p).map((d) => ({ x: d.y + (p - 1) * 0.5, y: d.sh }));
    const line = (label, data, color) => ({
      type: 'line',
      label,
      data,
      borderColor: color,
      borderWidth: 2,
      pointRadius: 0,
      pointHitRadius: 0,
      fill: false,
    });

    mk('cITS', {
      type: 'scatter',
      data: {
        datasets: [
          { label: '1 期作', data: pt(1), backgroundColor: PAL.blue, pointRadius: 4.5 },
          {
            label: '2 期作',
            data: pt(2),
            backgroundColor: '#fff',
            borderColor: PAL.blue,
            borderWidth: 1.6,
            pointRadius: 4.5,
          },
          line('1 期擬合', seg(1, 88, 99), PAL.blue),
          line('1 期擬合（調價後）', seg(1, 100, 113), PAL.blue),
          line('2 期擬合', seg(2, 88, 99), PAL.sky),
          line('2 期擬合（調價後）', seg(2, 100, 113), PAL.sky),
        ],
      },
      plugins: [
        {
          id: 'brk',
          afterDatasetsDraw(ch) {
            const { ctx } = ch;
            const px = ch.scales.x.getPixelForValue(99.75);
            ctx.save();
            ctx.strokeStyle = PAL.zeroLine;
            ctx.lineWidth = 1.6;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(px, ch.chartArea.top);
            ctx.lineTo(px, ch.chartArea.bottom);
            ctx.stroke();
            ctx.fillStyle = PAL.red;
            ctx.font = 'bold 11px "Noto Sans TC", sans-serif';
            ctx.fillText('100 年調價 +3 元', px + 6, ch.chartArea.top + 13);
            ctx.restore();
          },
        },
      ],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { filter: (l) => !l.text.includes('調價後'), font: { size: 11 } } },
          tooltip: {
            filter: (item) => item.datasetIndex < 2,
            callbacks: {
              label: (x) => ` ${Math.floor(x.parsed.x)} 年 ${x.parsed.x % 1 ? 2 : 1} 期：${x.parsed.y.toFixed(1)}%`,
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            min: 88,
            max: 114,
            ticks: { stepSize: 2, font: { size: 11 }, callback: (v) => v + ' 年' },
            grid: { display: false },
          },
          y: {
            title: { display: true, text: '計畫＋輔導收購占比（%）', font: { size: 11.5 } },
            ticks: { font: { size: 11 } },
            grid: { color: PAL.grid },
          },
        },
      },
    });

    const sig = (m) => Math.abs(m.b / m.se) > tCrit(m.df);
    const row = (a, b, m, hl = false) => `<tr${hl ? ' class="row-highlight"' : ''}>
      <td class="txt-left">${a}</td><td class="txt-left">${b}</td>
      <td><b>${m.b.toFixed(2)}</b></td><td>${m.se.toFixed(2)}</td>
      <td>${(m.b / m.se).toFixed(2)}</td><td>${m.n}</td>
      <td class="${sig(m) ? 'val-pos' : 'val-muted'}">${sig(m) ? '是' : '否'}</td>
    </tr>`;
    const SEG = { pre: '88–99 年內（調價前）', post: '100–113 年內（調價後）' };
    $('#tITS').innerHTML =
      `<thead><tr>
        <th>斷點</th><th>樣本</th><th>水準跳升<br>（百分點）</th><th>SE</th><th>t</th><th>n</th><th>顯著<br>（5%）</th>
      </tr></thead><tbody>` +
      I.main.map((m) => row('<b>100 年（真實調價）</b>', `88–113 年，${m.l}`, m, true)).join('') +
      I.placebo.map((m) => row(`${m.K} 年（假政策年）`, SEG[m.seg], m)).join('') +
      I.pctrl.map((m) => row(`${m.K} 年（假政策年）`, SEG[m.seg] + '，加控制市價', m)).join('') +
      '</tbody>';

    const hit = I.placebo.filter(sig);
    const C = I.main[1];
    const [P93, P103] = I.pctrl;
    const tv = (m) => (m.b / m.se).toFixed(2);
    $('#itsNote').innerHTML = `<b>100 年的斷點很明顯：</b>計畫＋輔導收購占比在調價當期跳升約 <b>${M.b.toFixed(1)} 個百分點</b>（t = ${(M.b / M.se).toFixed(2)}），加入市價控制後仍有 ${C.b.toFixed(1)} 個百分點（t = ${(C.b / C.se).toFixed(2)}）；斜率變化則不顯著（${M.s.toFixed(2)}，SE ${M.sse.toFixed(2)}）—— 是一次性的跳升，不是之後逐年加速。
      <b>但假政策年沒有全部過關：</b>${I.placebo.length} 個假斷點裡有 <b>${hit.length} 個</b>也顯著（${hit.map((m) => `${m.K} 年 ${m.b.toFixed(1)}`).join('、')} 個百分點，都是下降）。所以這條序列本身就有好幾次結構變動，ITS 能確認「100 年有一次明顯跳升」，但不能把它全部歸給調價 —— 同年的配額、資格或其他政策變動本站無法逐一排除。
      <b>這兩個斷點各有可查的背景：</b>
      <b>93 年</b>主要是市價：93 年 2 期收穫期市價升到約 20 元，高於輔導公告價 18 元，價差由正翻負；農業部亦將 93–95 年收購量較 90–92 年減少約 45% 歸因於休耕轉作（稻作面積 30.35 → 25.64 萬公頃）、92 年 2 期起增辦餘糧收購提振市價，以及良質米導向自由市場。加入市價控制後，93 年斷點縮為 ${P93.b.toFixed(1)} 個百分點（t = ${tv(P93)}），不再顯著。
      <b>103 年</b>則不是市價：加入市價控制後仍有 ${P103.b.toFixed(1)} 個百分點（t = ${tv(P103)}）。同年農糧署自 <b>103 年第 1 期作起</b>同步實施兩項資格收緊 —— 限收「優良水稻推廣品種」與「停收再生稻（含落粒栽培）」（農業部《革新稻米產業發展策略》及農糧署公告），這可對應為何 103 年 1、2 期作收購占比同步下滑（分別約 −7.4、−7.5 個百分點）。（另補註：嗣後農委會於 110 年 8 月修正驗收標準，自 110 年第 2 期作起放寬再生稻得配合「稻作四選三」機制繳交公糧。）
      另注意：調價前只有 22 個期作點，Newey-West SE 在這麼短的序列上偏樂觀，t 值應保守看待。`;
  }

  function drawRobust() {
    const R = ROBUST;
    const COL = { new: PAL.blue, old: '#c95b16', both: PAL.muted };
    const base = {
      new: [COUNTY_FE.specs[0].m, WCB.new],
      old: [ERA.eras[0].m, WCB.old],
      both: [ERA.eras[2].m, WCB.pooled],
    };

    mk('cLOO', {
      type: 'scatter',
      data: {
        datasets: R.map((r) => ({
          label: r.l,
          data: r.loo.map((m) => ({ x: m.y, y: m.p })),
          showLine: true,
          borderColor: COL[r.k],
          backgroundColor: COL[r.k],
          borderWidth: 1.8,
          pointRadius: 4,
          fill: false,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { font: { size: 11.5 }, usePointStyle: true, boxWidth: 8 } },
          tooltip: {
            callbacks: {
              title: (c) => `剔除 ${c[0].parsed.x} 年`,
              label: (c) => {
                const m = R[c.datasetIndex].loo[c.dataIndex];
                return ` ${R[c.datasetIndex].l}：β = ${m.b.toFixed(3)}，bootstrap p = ${m.p.toFixed(3)}`;
              },
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            min: 88,
            max: 114,
            ticks: { stepSize: 2, font: { size: 11 }, callback: (v) => v + ' 年' },
            title: { display: true, text: '剔除的年度', font: { size: 11.5 } },
            grid: { display: false },
          },
          y: {
            min: 0,
            suggestedMax: 0.35,
            title: { display: true, text: 'wild cluster bootstrap p', font: { size: 11.5 } },
            ticks: { stepSize: 0.05, font: { size: 11 } },
            grid: {
              color: (ctx) => (Math.abs(ctx.tick.value - 0.05) < 1e-9 ? PAL.zeroLine : PAL.grid),
              lineWidth: (ctx) => (Math.abs(ctx.tick.value - 0.05) < 1e-9 ? 2 : 1),
            },
          },
        },
      },
    });

    const rng = (a, f = 3) => `${Math.min(...a).toFixed(f)} ～ ${Math.max(...a).toFixed(f)}`;
    const flips = (r) => r.loo.filter((m) => (m.p < 0.05) !== (base[r.k][1] < 0.05));
    $('#tRob').innerHTML =
      `<thead><tr>
        <th>樣本</th><th>全樣本 β<br>（bootstrap p）</th><th>留一年度 β 範圍</th>
        <th>留一年度 p 範圍</th><th>剔除後顯著性翻轉的年度</th>
        <th>價差率 β<br>（每 1 個百分點）</th><th>價差率 p</th>
      </tr></thead><tbody>` +
      R.map((r) => {
        const [m, p] = base[r.k];
        const f = flips(r);
        return `<tr>
          <td class="txt-left"><b>${r.l}</b></td>
          <td>${m.b.toFixed(3)}（${p.toFixed(3)}）</td>
          <td>${rng(r.loo.map((x) => x.b))}</td>
          <td>${rng(r.loo.map((x) => x.p))}</td>
          <td class="${f.length ? 'val-neg' : 'val-muted'}">${
            f.length ? f.map((x) => `${x.y} 年（p = ${x.p.toFixed(3)}）`).join('、') : '無'
          }</td>
          <td>${r.ratio.b.toFixed(4)}（SE ${r.ratio.se.toFixed(4)}）</td>
          <td>${r.ratio.p.toFixed(3)}</td>
        </tr>`;
      }).join('') +
      '</tbody>';

    const [n, o, b] = R;
    $('#robNote').innerHTML = `<b>兩個顯著性標籤都只靠一兩個年度撐著。</b>新制全樣本 p = ${WCB.new.toFixed(3)}（不顯著），但只要剔除 <b>${flips(n).map((x) => x.y).join('、')} 年</b>，p 就降到 ${flips(n).map((x) => x.p.toFixed(3)).join('、')}；舊制全樣本 p = ${WCB.old.toFixed(3)}（顯著），剔除 <b>${flips(o).map((x) => x.y).join('、')} 年</b>則升到 ${flips(o).map((x) => x.p.toFixed(3)).join('、')}；就連合併樣本（全樣本 p = ${WCB.pooled.toFixed(3)}）剔除 <b>${flips(b).map((x) => x.y).join('、')} 年</b>後也會翻成不顯著（p = ${flips(b).map((x) => x.p.toFixed(3)).join('、')}）。
      <b>站得住的是量級：</b>新制 β 在 ${rng(n.loo.map((x) => x.b))} 之間，舊制在 ${rng(o.loo.map((x) => x.b), 2)} 之間 —— 剔除哪一年都一樣，舊制的最低值仍是新制最高值的 5 倍以上。
      <b>改用價差率後，</b>新制仍不顯著（p = ${n.ratio.p.toFixed(3)}），舊制變成邊際（p = ${o.ratio.p.toFixed(3)}），合併樣本 p = ${b.ratio.p.toFixed(3)}。價差的定義不改變方向，但同樣顯示顯著性的邊界很薄。`;
  }

  /* ==========================================================================
     5. 資料與方法 — 16 CSV 下載清單 (p-about)
     ========================================================================== */
  function renderDownloads() {
    $('#dl').innerHTML = DATA.files
      .map(
        (f) => `<a class="dl-card" href="${f.href}" download>
          <span class="dl-icon" aria-hidden="true">CSV</span>
          <span class="dl-meta">
            <span>${f.label}</span>
            <span class="dl-file">${f.href}</span>
          </span>
        </a>`
      )
      .join('');
  }

  /* ==========================================================================
     Lazy Tab Rendering, Dirty-Tracking & Routing
     ========================================================================== */
  const TABS = [
    ['p-trend', '01', '市價趨勢'],
    ['p-policy', '02', '公糧 vs 市價'],
    ['p-tiers', '03', '分級機制'],
    ['p-stats', '04', '統計檢驗'],
    ['p-about', '05', '資料與方法'],
  ];

  const UNIT_TABS = new Set(['p-trend', 'p-policy', 'p-tiers', 'p-stats']);
  const renderedTabs = new Set();
  const dirtyTabs = new Set();
  let activeTab = 'p-trend';

  const TAB_RENDERERS = {
    'p-trend'() {
      drawKPITrend();
      drawTrend();
      drawAnnual();
    },
    'p-policy'() {
      drawPolicy();
      drawPolicyTable();
    },
    'p-tiers'({ unitOnly = false } = {}) {
      if (unitOnly) {
        drawQuota();
        updateReformNote();
        drawTiers();
        drawVariety();
      } else {
        drawQuota();
        drawReform();
        drawTiers();
        drawPeriod();
        drawT33();
        drawCropVer();
        drawCrop();
        drawVariety();
      }
    },
    'p-stats'({ unitOnly = false } = {}) {
      if (unitOnly) {
        drawScatter({ unitOnly: true });
        drawSeason({ unitOnly: true });
        drawFE({ unitOnly: true });
        drawEra({ unitOnly: true });
        drawDiff();
      } else {
        drawScatter();
        drawSeason();
        drawFE();
        drawEra();
        drawLadder();
        drawITS();
        drawRobust();
        drawDiff();
      }
    },
    'p-about'() {
      renderDownloads();
    },
  };

  function updateUnitTags() {
    $$('.utag[id]').forEach((el) => {
      if (el.id === 'uSeason') return; // uSeason is static period label
      el.textContent = UL();
    });
  }

  function ensureTabRendered(tabId) {
    updateUnitTags();
    if (!renderedTabs.has(tabId)) {
      TAB_RENDERERS[tabId]({ unitOnly: false });
      renderedTabs.add(tabId);
      dirtyTabs.delete(tabId);
    } else if (dirtyTabs.has(tabId)) {
      TAB_RENDERERS[tabId]({ unitOnly: true });
      dirtyTabs.delete(tabId);
    }
  }

  // Render navigation tabs
  $('#nav').innerHTML = TABS.map(
    ([id, idx, label], i) =>
      `<button type="button" class="tb${i === 0 ? ' on' : ''}" id="tab-${id}" role="tab" aria-controls="${id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-t="${id}"><span class="t-idx" aria-hidden="true">${idx}</span>${label}</button>`
  ).join('');

  function switchTab(id, opts = {}) {
    const { updateHash = true, scroll = true, focus = false } = opts;
    const target = TABS.some(([tid]) => tid === id) ? id : TABS[0][0];
    activeTab = target;

    $$('#nav button.tb').forEach((btn) => {
      const on = btn.dataset.t === target;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
      if (on && focus) btn.focus();
    });

    $$('section.panel').forEach((p) => p.classList.toggle('on', p.id === target));

    // Render panel NOW while it is visible (so Chart.js measures true dimensions)
    ensureTabRendered(target);

    if (updateHash) {
      const slug = '#' + target.replace(/^p-/, '');
      if (location.hash !== slug) history.replaceState(null, '', slug);
    }
    if (scroll) window.scrollTo({ top: 0, behavior: 'auto' });

    if (
      typeof gtag === 'function' &&
      location.hostname !== 'localhost' &&
      location.hostname !== '127.0.0.1'
    ) {
      gtag('event', 'tab_view', { tab_id: target });
    }
  }

  $$('#nav button.tb').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.t)));

  $('#nav').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    const btns = $$('#nav button.tb');
    const idx = btns.indexOf(document.activeElement);
    if (idx < 0) return;
    e.preventDefault();
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % btns.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx + btns.length - 1) % btns.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = btns.length - 1;
    switchTab(btns[nextIdx].dataset.t, { focus: true });
  });

  // Global Unit Switcher — re-renders active tab immediately, marks other unit tabs dirty
  $('#unitSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.u === UMODE) return;
    UMODE = b.dataset.u;
    $$('#unitSeg button').forEach((x) => {
      const on = x === b;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', String(on));
    });
    UNIT_TABS.forEach((tid) => {
      if (renderedTabs.has(tid)) dirtyTabs.add(tid);
    });
    ensureTabRendered(activeTab);
  });

  // Support both tab hashes (#stats) and deep section anchors (#s-fe, #t-reform)
  function navigateToHash(rawHash, { scroll = true } = {}) {
    const h = (rawHash || '').replace(/^#/, '');
    if (!h) {
      switchTab(TABS[0][0], { updateHash: false, scroll: false });
      return;
    }
    if (TABS.some(([tid]) => tid === 'p-' + h)) {
      switchTab('p-' + h, { updateHash: false, scroll });
      return;
    }
    const targetEl = document.getElementById(h);
    const parentPanel = targetEl ? targetEl.closest('section.panel') : null;
    if (parentPanel) {
      switchTab(parentPanel.id, { updateHash: false, scroll: false });
      requestAnimationFrame(() => targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return;
    }
    switchTab(TABS[0][0], { updateHash: false, scroll: false });
  }

  window.addEventListener('hashchange', () => navigateToHash(location.hash, { scroll: true }));

  /* ---------- TOC Scroll-Spy (for p-tiers & p-stats) ---------- */
  if ('IntersectionObserver' in window) {
    const setupScrollSpy = (panelId) => {
      const panel = $('#' + panelId);
      if (!panel) return;
      const links = [...panel.querySelectorAll('.toc a[href^="#"]')];
      const map = new Map();
      links.forEach((a) => {
        const sec = document.getElementById(a.getAttribute('href').slice(1));
        if (sec) map.set(sec, a);
      });
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            links.forEach((a) => a.classList.remove('active'));
            const link = map.get(entry.target);
            if (link) link.classList.add('active');
          });
        },
        { rootMargin: '-18% 0px -70% 0px', threshold: 0 }
      );
      map.forEach((_, sec) => observer.observe(sec));
    };
    setupScrollSpy('p-tiers');
    setupScrollSpy('p-stats');
  }

  /* ---------- Print Support: Render all tabs before printing ---------- */
  window.addEventListener('beforeprint', () => {
    TABS.forEach(([tid]) => ensureTabRendered(tid));
  });

  /* ---------- Chart.js Fallback Warning (Tables & KPIs Still Render!) ---------- */
  if (!HAS_CHART) {
    const warn = document.createElement('div');
    warn.className = 'callout bad';
    warn.innerHTML =
      '<b>無法載入圖表程式庫（Chart.js）。</b>請確認網路連線或未封鎖 <code>cdn.jsdelivr.net</code> 後重新整理；各區塊統計數字、表格與原始 CSV 下載仍可正常使用。';
    $('main').prepend(warn);
  }

  /* ---------- Initial Boot ---------- */
  navigateToHash(location.hash, { scroll: false });
})();
