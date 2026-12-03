import clsx from 'clsx';
import { format } from 'date-fns';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { CheckinCard, CheckinDialog } from '../components/Checkin';
import { DayDialog } from '../components/dialogs/DayDialog';
import { EntryDialog } from '../components/dialogs/EntryDialog';
import { SnackDialog } from '../components/dialogs/SnackDialog';
import { EntryRow } from '../components/EntryRow';
import { Icon } from '../components/Icon';
import { useModals } from '../components/Modal';
import { hasPlannedCard, PlannedCard } from '../components/plans/PlannedCard';
import { usePlanActions } from '../components/plans/usePlanActions';
import { SampleBanner } from '../components/SampleBanner';
import { save } from '../components/toast';
import { Button, Chip, Dot, IconButton, PageHead, SectionHead, vars } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useToday } from '../data/hooks';
import { put } from '../data/ops';
import type { Entry, Exercise, Snack } from '../db/types';
import { painColor } from '../lib/colors';
import { addDays, dayOfMonth, fmtLong, parseDate, relDay, weekStartOf, type DateStr } from '../lib/dates';
import { fmtDuration } from '../lib/format';
import { uid } from '../lib/ids';
import { checkinsOn, entriesOn, exerciseColor, latestPain, snackDuration, snackQueue, summarize, typeOf } from '../lib/model';

export function TodayPage() {
  const t = useToday();
  return (
    <>
      <PageHead title="Today" eyebrow={fmtLong(t)} />
      <SampleBanner />
      <div className="today-grid">
        <div className="stack">
          <PlannedCard />
          <TodayTraining />
          <SnackList />
        </div>
        <div className="stack">
          <FeelingCard />
          <WeekStrip />
        </div>
      </div>
    </>
  );
}

// ---------- logging a snack ----------
function useLogSnack() {
  const d = useData();
  return async (snack: Snack, ex: Exercise, date: DateStr) => {
    const entry: Entry = { id: uid('en'), exerciseId: ex.id, date, notes: '', source: 'snack', snackId: snack.id, createdAt: Date.now() };
    if (Array.isArray(snack.sets)) entry.sets = snack.sets.map((s) => ({ ...s }));
    else entry.values = { ...(snack.values ?? {}) };
    const inverse = await save([put('entries', entry)]);
    if (inverse) toast(`Logged ${ex.name} · ${summarize(typeOf(d, ex), entry)}`, { action: { label: 'Undo', onClick: () => void save(inverse) } });
  };
}

// ---------- timer chime ----------
let audioCtx: AudioContext | null = null;
function primeAudio() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx && !audioCtx) audioCtx = new Ctx();
    if (audioCtx?.state === 'suspended') void audioCtx.resume();
  } catch {
    /* audio unavailable */
  }
}
function chime() {
  try {
    if (audioCtx) {
      const t0 = audioCtx.currentTime;
      [0, 0.22, 0.44].forEach((t, i) => {
        const o = audioCtx!.createOscillator();
        const g = audioCtx!.createGain();
        o.frequency.value = i === 2 ? 1318.5 : 880;
        o.connect(g);
        g.connect(audioCtx!.destination);
        g.gain.setValueAtTime(0.0001, t0 + t);
        g.gain.exponentialRampToValueAtTime(0.28, t0 + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + t + (i === 2 ? 0.5 : 0.18));
        o.start(t0 + t);
        o.stop(t0 + t + 0.55);
      });
    }
    navigator.vibrate?.([120, 80, 120]);
  } catch {
    /* ignore */
  }
}

// ---------- mini-exercises ----------
type Timer = { snackId: string; total: number; end: number; key: number };

function SnackList() {
  const d = useData();
  const t = useToday();
  const navigate = useNavigate();
  const modals = useModals();
  const logSnack = useLogSnack();
  const queue = useMemo(() => snackQueue(d, t), [d, t]);
  const [timer, setTimer] = useState<Timer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const chimed = useRef<number | null>(null);

  const left = timer ? Math.max(0, (timer.end - now) / 1000) : 0;
  const ready = !!timer && left <= 0;

  useEffect(() => {
    if (!timer || ready) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [timer, ready]);

  useEffect(() => {
    if (ready && timer && chimed.current !== timer.key) {
      chimed.current = timer.key;
      chime();
    }
  }, [ready, timer]);

  const addSnack = () => modals.open((close) => <SnackDialog onClose={close} />);

  return (
    <section className="card">
      <SectionHead title="Mini-exercises">
        <Button size="sm" kind="ghost" onClick={() => navigate('/library/snacks')}>
          Manage
        </Button>
      </SectionHead>
      {queue.length ? (
        <div className="snack-list">
          {queue.map(({ snack, ex, stats }) => {
            const rx = summarize(typeOf(d, ex), snack);
            const seconds = snackDuration(snack);
            const mine = timer?.snackId === snack.id;
            const frac = mine && timer.total ? 1 - left / timer.total : 0;
            return (
              <div className={clsx('snack-row', mine && 'timing', mine && ready && 'ready')} key={snack.id}>
                <Dot color={exerciseColor(d, ex)} className="entry-dot" />
                <button
                  type="button"
                  className="snack-row-main"
                  title="Log a different amount"
                  onClick={() => modals.open((close) => <EntryDialog exerciseId={ex.id} date={t} initial={snack} source="snack" snackId={snack.id} onClose={close} />)}
                >
                  <span className="entry-name">{ex.name}</span>
                  <span className="entry-sum">{snack.instruction ? `${rx} · ${snack.instruction}` : rx}</span>
                </button>
                <span className={clsx('snack-tally', !stats.need && 'met')} title="Done today">
                  {snack.perDay ? `${stats.doneToday}/${snack.perDay}` : stats.doneToday ? `${stats.doneToday}×` : '–'}
                </span>
                {seconds ? (
                  mine && !ready ? (
                    <Button size="sm" className="snack-countdown" title="Stop timer" onClick={() => setTimer(null)}>
                      {fmtDuration(Math.ceil(left)).replace(' s', 's')}
                    </Button>
                  ) : (
                    <IconButton
                      icon="timer"
                      label={`Start ${fmtDuration(seconds)} timer`}
                      onClick={() => {
                        primeAudio();
                        setNow(Date.now());
                        setTimer({ snackId: snack.id, total: seconds, end: Date.now() + seconds * 1000, key: Date.now() });
                      }}
                    />
                  )
                ) : (
                  <span />
                )}
                <Button
                  size="sm"
                  icon="check"
                  kind={mine && ready ? 'primary' : 'default'}
                  aria-label={`Log ${ex.name}, ${rx}`}
                  onClick={() => {
                    if (mine) setTimer(null);
                    void logSnack(snack, ex, t);
                  }}
                >
                  Done
                </Button>
                {mine && <span className="snack-progress" style={vars({ '--p': String(frac) })} aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="snack-empty">
          <p className="muted">Short things you can do any time, like a 60 second plank. Add one to log it from here with a tap.</p>
          <Button size="sm" icon="plus" onClick={addSnack}>
            Add a mini-exercise
          </Button>
        </div>
      )}
    </section>
  );
}

function TodayTraining() {
  const d = useData();
  const t = useToday();
  const navigate = useNavigate();
  const plans = usePlanActions();
  const entries = entriesOn(d, t);
  return (
    <section className="card">
      <SectionHead title="Today's training">
        {/* With nothing planned the Planned card is hidden, so Today still has a way in to planning. */}
        {!hasPlannedCard(d, t) && (
          <Button size="sm" kind="ghost" icon="calendar" onClick={() => plans.newPlan(t)}>
            Plan a workout
          </Button>
        )}
        <Button size="sm" kind="primary" icon="plus" onClick={() => navigate('/log')}>
          Log exercise
        </Button>
      </SectionHead>
      {entries.length ? (
        <div className="entry-list">
          {entries.map((e) => (
            <EntryRow key={e.id} entry={e} />
          ))}
        </div>
      ) : (
        <p className="muted">Nothing logged yet today.</p>
      )}
    </section>
  );
}

function FeelingCard() {
  const d = useData();
  const t = useToday();
  const navigate = useNavigate();
  const modals = useModals();
  const list = checkinsOn(d, t);
  const latest = list[list.length - 1];
  const parts = d.bodyPartsSorted.filter((b) => b.active);
  return (
    <section className="card">
      <SectionHead title="How you feel">
        <Button size="sm" kind={list.length ? 'ghost' : 'primary'} icon="checkin" onClick={() => navigate('/checkin')}>
          {list.length ? 'Check in again' : 'Check in'}
        </Button>
      </SectionHead>
      {latest ? <CheckinCard checkin={latest} onEdit={() => modals.open((close) => <CheckinDialog checkin={latest} onClose={close} />)} /> : <p className="muted">No check-in yet today.</p>}
      {parts.length > 0 && (
        <div className="bp-status">
          {parts.map((bp) => {
            const last = latestPain(d, bp.id);
            return (
              <div className="bp-status-row" key={bp.id}>
                <span className="bp-status-name">{bp.name}</span>
                {last ? (
                  <span className="pain-chip" style={vars({ '--c': painColor(last.score) })}>
                    <b>{last.score}</b>
                    {relDay(last.date, t)}
                  </span>
                ) : (
                  <span className="muted small">not rated</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function WeekStrip() {
  const d = useData();
  const t = useToday();
  const navigate = useNavigate();
  const modals = useModals();
  const start = weekStartOf(t, d.weekStart);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  let active = 0;
  const seenTypes = new Map<string, { name: string; color: string }>();
  const cols = days.map((day) => {
    const all = entriesOn(d, day);
    const training = all.filter((e) => e.source !== 'snack');
    const snacks = all.length - training.length;
    const checks = checkinsOn(d, day).length;
    if (training.length) active++;
    const types = new Map<string, { name: string; color: string }>();
    for (const e of training) {
      const ty = typeOf(d, d.exercises.get(e.exerciseId));
      types.set(ty.id, ty);
      seenTypes.set(ty.id, ty);
    }
    return (
      <button
        type="button"
        key={day}
        className={clsx('week-day', day === t && 'today', day > t && 'future')}
        aria-label={fmtLong(day)}
        onClick={() => modals.open((close) => <DayDialog date={day} onClose={close} />)}
      >
        <span className="week-dow">{format(parseDate(day), 'EEEEE')}</span>
        <span className="week-num">{dayOfMonth(day)}</span>
        <span className="week-dots">
          {[...types.values()].map((ty) => (
            <i key={ty.name} style={vars({ '--c': ty.color })} title={ty.name} />
          ))}
        </span>
        <span className="week-extra">
          {snacks > 0 && <span title={`${snacks} snacks`}>+{snacks}</span>}
          {checks > 0 && (
            <span className="week-heart" title={`${checks} check-ins`}>
              <Icon name="heart" size={12} />
            </span>
          )}
        </span>
      </button>
    );
  });
  return (
    <section className="card">
      <SectionHead title="This week">
        <Button size="sm" kind="ghost" onClick={() => navigate('/calendar')}>
          Calendar
        </Button>
      </SectionHead>
      <div className="week-strip">{cols}</div>
      <div className="week-foot">
        <span>
          <b>{active}</b> training {active === 1 ? 'day' : 'days'} so far
        </span>
        <span className="chips">
          {[...seenTypes.values()].map((ty) => (
            <Chip key={ty.name} label={ty.name} color={ty.color} small />
          ))}
        </span>
      </div>
    </section>
  );
}
