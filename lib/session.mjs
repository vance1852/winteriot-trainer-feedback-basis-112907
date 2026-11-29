// 会话归约器：把合成脚片、姿态台与教学台事件按到达顺序归约成确定的会话状态。
//
// 设计要点：
//   - 事件数组顺序即到达顺序（与两次 TCP 连接的回放顺序一致）；
//   - 样本/实显证据可带 received（迟到回传时间），没有 received 视为覆盖窗结束即到；
//   - 指纹去重保证 wire 重连与 records.json 合并摄入时幂等；
//   - 越过动作窗后到达的回传只完善记录，绝不重新弹旧提示。
import { confirmsStart, bestPairFor } from './samples.mjs';
import { CueStatus, windowState, inWindow, inQuiet, cueLimitReached } from './trials.mjs';

/** 事件指纹：同一物理事件无论从哪个连接/文件来都只计一次。 */
export function fingerprint(envelope) {
  const r = envelope.record ?? envelope;
  if (r.kind === 'sample') {
    return `sample:${r.device}:${r.trial}:${r.marker}:${r.span[0]}-${r.span[1]}:${r.value.join('.')}`;
  }
  if (r.kind === 'offered' || r.kind === 'shown') {
    return `display:${r.kind}:${r.trial}:${r.cue}:${r.at}`;
  }
  if (r.kind === 'reset') {
    return `reset:${r.stance}:${r.at}`;
  }
  if (r.kind === 'coach-confirm') {
    return `offer:${r.kind}:${r.trial}:${r.at}`;
  }
  return `unknown:${JSON.stringify(r)}`;
}

/** 到达 tick：迟到回传用 received，其余按事件自身时间。 */
export function arrivalTickOf(record) {
  if (record.received != null) return record.received;
  if (record.kind === 'sample') return record.span[1];
  return record.at;
}

function emptyTrialState() {
  return {
    feet: { L: [], R: [] },
    allSamples: [],
    cues: [],
    anomalies: [],
    started: false,
    startBasis: null,
    pair: null,
    resetSeen: null,
  };
}

export function createSession(records) {
  return {
    plan: structuredClone(records.trials),
    axes: structuredClone(records.axes),
    rules: structuredClone(records.rules),
    course: structuredClone(records.course),
    trials: Object.fromEntries(Object.keys(records.trials).map(id => [id, emptyTrialState()])),
    resets: [],
    seen: new Set(),
    order: [],
    nowTick: -Infinity,
  };
}

function noteAnomaly(session, trialId, code, detail) {
  const state = session.trials[trialId];
  if (state) state.anomalies.push({ code, detail });
}

function ingestSample(session, record) {
  const trial = session.plan[record.trial];
  const state = session.trials[record.trial];
  if (!trial) {
    noteAnomaly(session, record.trial, 'unknown-trial', record.device);
    return;
  }
  // 换边后旧脚片离线回传有时仍用前一套动作短码：短码必须与 trial 声明一致。
  if (record.marker !== trial.marker) {
    noteAnomaly(session, record.trial, 'marker-reuse-different-trial', {
      device: record.device,
      marker: record.marker,
      expected: trial.marker,
    });
    return;
  }
  if (record.stance !== trial.stance) {
    noteAnomaly(session, record.trial, 'stance-mismatch', {
      device: record.device,
      stance: record.stance,
      expected: trial.stance,
    });
    return;
  }

  const arrivalTick = arrivalTickOf(record);
  const late = !inWindow(trial, arrivalTick);
  const sample = { ...record, arrivalTick, late };
  state.allSamples.push(sample);
  state.feet[record.device].push(sample);

  // 单脚仍足以确认动作已开始 → 保留进度；满足双脚配对门槛时升级为 pair。
  if (confirmsStart(record, trial)) {
    state.started = true;
    if (refreshPair(state, sample, session.rules)) {
      state.startBasis = 'pair';
    } else if (state.startBasis !== 'pair') {
      state.startBasis = 'single-foot';
    }
  } else {
    // 即使覆盖窗不与允许时长相交，也尝试刷新配对（补回数据要完善记录）。
    refreshPair(state, sample, session.rules);
  }

  if (late) {
    noteAnomaly(session, record.trial, 'late-backfill-record-only', {
      device: record.device,
      arrivalTick,
      windowClosedAt: trial.span[1],
    });
  }
}

/**
 * 用新到样本刷新当前最优可比较对。
 * 只有通过 paiable（同窗/相容站姿/最少重叠）才能成组；
 * 重叠更长的新对（含迟到补回）会替换旧对，并保留样本上的 late 标记。
 */
function refreshPair(state, sample, rules) {
  const partnerFoot = sample.device === 'L' ? 'R' : 'L';
  const partner = bestPairFor(sample, state.feet[partnerFoot], rules);
  if (!partner) return false;
  const candidate = { [sample.device]: sample, [partnerFoot]: partner };
  if (!state.pair) {
    state.pair = candidate;
    return true;
  }
  const currentOverlap = overlapOf(state.pair);
  const candidateOverlap = overlapOf(candidate);
  if (candidateOverlap > currentOverlap) state.pair = candidate;
  return true;
}

function overlapOf(pair) {
  const [a, b] = [pair.L, pair.R];
  const start = Math.max(a.span[0], b.span[0]);
  const end = Math.min(a.span[1], b.span[1]);
  return Math.max(0, end - start);
}

function ingestOffer(session, record) {
  const state = session.trials[record.trial];
  const trial = session.plan[record.trial];
  if (!state) return;
  const tick = record.at;

  if (record.kind === 'coach-confirm') {
    // 教学台转人工：记录是否仍在窗口内，留给教练人工观察接手。
    const closed = windowState(trial, tick) === 'closed';
    state.cues.push({
      kind: 'coach-confirm',
      cue: record.kind,
      offeredAt: tick,
      status: closed ? CueStatus.WINDOW_CLOSED : CueStatus.MANUAL_HANDOFF,
      engineVerdict: closed ? '动作窗已越过' : '需要教练人工继续接手',
    });
    return;
  }

  // 教学台主动提议的抽象提示：登记台账，并附引擎当时的独立判定用于追查。
  const verdict = { status: CueStatus.OFFERED, reason: '教学台提议' };
  if (cueLimitReached(state, session.rules)) {
    verdict.status = CueStatus.LIMIT_REACHED;
    verdict.reason = '一个动作周期最多一条当前提示';
  } else if (windowState(trial, tick) === 'closed') {
    verdict.status = CueStatus.WINDOW_CLOSED;
    verdict.reason = '动作窗已越过';
  } else if (inQuiet(tick, session.rules)) {
    verdict.status = CueStatus.SUPPRESSED_QUIET;
    verdict.reason = '教练人工观察时段';
  } else {
    const missing = ['L', 'R'].filter(f => state.feet[f].length === 0);
    if (missing.length > 0) {
      verdict.status = CueStatus.SINGLE_FOOT;
      verdict.reason = `缺样脚别 ${missing.join('/')}，不能给双脚力度纠正`;
    } else {
      const left = state.feet.L[0];
      const partner = bestPairFor(left, state.feet.R, session.rules);
      if (!partner) {
        verdict.status = CueStatus.NO_COMPARABLE_PAIR;
        verdict.reason = '相容站姿/同窗/最少重叠不足';
      }
    }
  }

  state.cues.push({
    kind: 'offered',
    cue: record.cue,
    offeredAt: tick,
    status: CueStatus.OFFERED,
    engineVerdict: verdict,
  });
}

function ingestShown(session, record) {
  const state = session.trials[record.trial];
  if (!state) return;
  const cue = state.cues.find(c => c.cue === record.cue && c.kind === 'offered');
  const arrivalTick = arrivalTickOf(record);
  if (!cue) {
    state.anomalies.push({ code: 'unexpected-shown', detail: { cue: record.cue, at: record.at } });
    return;
  }
  cue.status = CueStatus.SHOWN;
  cue.shownAt = record.at;
  cue.evidenceTick = arrivalTick;
  // 实显证据在动作窗关闭后才到达：只登记“已显示”，恢复时不得重弹。
  cue.lateEvidence = arrivalTick >= session.plan[record.trial].span[1];
}

function ingestReset(session, record) {
  session.resets.push({ stance: record.stance, at: record.at });
  for (const [id, trial] of Object.entries(session.plan)) {
    if (trial.stance === record.stance) {
      session.trials[id].resetSeen = record.at;
    }
    if (record.at > trial.span[0] && record.at < trial.span[1] && trial.stance !== record.stance) {
      noteAnomaly(session, id, 'reset-mid-window', { stance: record.stance, at: record.at });
    }
  }
}

/**
 * 摄入单条记录（或 {channel, session, record} 信封）。幂等：重复指纹直接跳过。
 * @returns {boolean} 是否为首次摄入
 */
export function ingestEvent(session, envelope) {
  const record = envelope.record ?? envelope;
  const fp = fingerprint(record);
  if (session.seen.has(fp)) return false;
  session.seen.add(fp);

  const tick = arrivalTickOf(record);
  session.nowTick = Math.max(session.nowTick, tick);
  session.order.push({ fp, tick, record });

  switch (record.kind) {
    case 'sample':
      ingestSample(session, record);
      break;
    case 'offered':
      ingestOffer(session, record);
      break;
    case 'coach-confirm':
      ingestOffer(session, record);
      break;
    case 'shown':
      ingestShown(session, record);
      break;
    case 'reset':
      ingestReset(session, record);
      break;
    default:
      session.anomalies ??= [];
      session.anomalies.push({ code: 'unknown-kind', detail: record.kind });
  }
  return true;
}

/** 合并摄入整份资料：events 与 offers 按到达 tick 稳定排序后归约。 */
export function ingestRecords(records) {
  const session = createSession(records);
  const all = [
    ...records.events.map(r => ({ source: 'events', r: r.record ?? r })),
    ...(records.offers ?? []).map(r => ({ source: 'offers', r: r.record ?? r })),
  ];
  all.sort((a, b) => arrivalTickOf(a.r) - arrivalTickOf(b.r));
  for (const { r } of all) ingestEvent(session, r);
  return session;
}

/** 只读快照：给教练终端与持久化使用。 */
export function snapshot(session) {
  const trials = {};
  for (const [id, state] of Object.entries(session.trials)) {
    const trial = session.plan[id];
    trials[id] = {
      span: trial.span,
      stance: trial.stance,
      marker: trial.marker,
      started: state.started,
      startBasis: state.startBasis,
      missingFeet: ['L', 'R'].filter(f => state.feet[f].length === 0),
      sampleCount: {
        L: state.feet.L.length,
        R: state.feet.R.length,
        backfilled: state.allSamples.filter(s => s.late).length,
      },
      pair: state.pair
        ? {
            L: state.pair.L.span,
            R: state.pair.R.span,
            backfilled: Boolean(state.pair.L.late || state.pair.R.late),
          }
        : null,
      cues: state.cues.map(c => ({
        kind: c.kind,
        cue: c.cue,
        status: c.status,
        offeredAt: c.offeredAt,
        shownAt: c.shownAt ?? null,
        lateEvidence: c.lateEvidence ?? false,
        engineVerdict: c.engineVerdict ?? null,
      })),
      resetSeen: state.resetSeen,
      anomalies: state.anomalies,
    };
  }
  return {
    nowTick: session.nowTick,
    resets: session.resets,
    trials,
    ingestedCount: session.order.length,
  };
}
