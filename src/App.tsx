/**
 * Benevolence Casino Corporation — app shell.
 * Owns persistent bankroll, player profile & screen name, 5-reward prize
 * progression, themes, audio/music mixer, periodic BCC prize teases, and
 * non-blocking eye-candy celebrations across Floor, Blackjack, Video Poker,
 * and 2-Player Tournament.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  makeRebateState,
  deserializeRebate,
  recordPlay,
  PlayRecorded,
  RebateState,
} from './core/rebate';
import {
  GOAL_CREDITS,
  PlayerProfile,
  Settings,
  START_BANKROLL,
  fmt,
  loadPersisted,
  savePersisted,
} from './ui/persist';
import {
  buildTeaseAnnouncement,
  getPrizeHype,
  getSelfWorthTier,
  TOTAL_REWARDS,
} from './ui/progression';
import {
  AiGame,
  buildAlreadyAtMilestoneMessage,
  buildMilestoneHandoffMessage,
  shouldStopForMilestone,
} from './ui/aiAutoPlay';
import { ThemeId } from './ui/themes';
import { setSfxVolume, sfx } from './ui/sfx';
import { attachMusicLifecycle, setMusicVolume } from './ui/music';
import {
  isLeaderboardAvailable,
  removeFromLeaderboard,
  syncLeaderboardScore,
  SyncScoreRequest,
} from './net/leaderboard';
import Floor from './ui/Floor';
import BlackjackTable from './ui/BlackjackTable';
import VideoPoker from './ui/VideoPoker';
import Tournament from './ui/Tournament';
import RebateMeter from './ui/RebateMeter';
import HotkeyLegend from './ui/HotkeyLegend';
import LeaderboardModal from './ui/LeaderboardModal';
import OnboardingModal from './ui/OnboardingModal';
import SettingsModal from './ui/SettingsModal';
import PrizeCeremonyModal from './ui/PrizeCeremonyModal';
import AiTakeoverModal, { AiModalMode } from './ui/AiTakeoverModal';
import WinCelebration, { CelebrationEvent, WinTier } from './ui/WinCelebration';

type Screen = 'floor' | 'blackjack' | 'videopoker' | 'tournament';

export default function App() {
  const initial = useRef(loadPersisted());
  const [screen, setScreen] = useState<Screen>('floor');
  const [bankroll, setBankroll] = useState(initial.current.bankroll);
  const [settings, setSettings] = useState<Settings>(initial.current.settings);
  const [profile, setProfile] = useState<PlayerProfile>(initial.current.profile);
  const [showSettings, setShowSettings] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(!initial.current.profile.onboarded);
  const [prizeModalMode, setPrizeModalMode] = useState<'redeem' | 'family-finale' | null>(null);
  const [aiModal, setAiModal] = useState<{ mode: AiModalMode; onConfirm?: () => void } | null>(
    null,
  );
  const [pendingAutoPlay, setPendingAutoPlay] = useState(false);
  const [aiDeliveredHands, setAiDeliveredHands] = useState(0);
  const [teaseToast, setTeaseToast] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<CelebrationEvent | null>(null);
  const [lbSummary, setLbSummary] = useState<{ rank: number; totalPlayers: number } | null>(null);

  const updateLbSummary = useCallback(
    (next: { rank: number; totalPlayers: number } | null) => {
      setLbSummary((prev) => {
        if (prev === null && next === null) return prev;
        if (prev && next && prev.rank === next.rank && prev.totalPlayers === next.totalPlayers) {
          return prev;
        }
        return next;
      });
    },
    [],
  );

  const canLeaderboard = isLeaderboardAvailable();

  const rebateRef = useRef<RebateState>(deserializeRebate(initial.current.rebate));
  const [rebateTick, setRebateTick] = useState(0);
  const bankrollRef = useRef(bankroll);
  bankrollRef.current = bankroll;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const celIdRef = useRef(0);
  const celTimerRef = useRef<number | null>(null);
  const teaseTimerRef = useRef<number | null>(null);
  /** If the player clicks "claim later", suppress auto-popup for this reward tier. */
  const snoozedRewardRef = useRef<number>(-1);
  /** Slightly longer celebration beat when AI just delivered the player across the milestone. */
  const aiMilestoneStopRef = useRef(false);
  const lastSyncedSigRef = useRef('');
  const lastSyncedMetaRef = useRef({ name: '', rewards: -1 });
  const lastSyncAtRef = useRef(0);
  const syncTimerRef = useRef<number | null>(null);
  const syncInFlightRef = useRef<Promise<void> | null>(null);

  // Deep link (?t=CODE): land in the tournament as a guest (after onboarding if first-time).
  const [inviteRoom, setInviteRoom] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('t');
    if (!t) return;
    const code = t.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 5);
    params.delete('t');
    const qs = params.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash,
    );
    if (code.length === 5) {
      setInviteRoom(code);
      if (initial.current.profile.onboarded) {
        setScreen('tournament');
      }
    }
  }, []);

  // Apply active theme to <html> so the entire viewport (including body) themes seamlessly.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings.theme]);

  // Sync audio volumes + lifecycle
  useEffect(() => {
    setSfxVolume(settings.sfxVolume);
  }, [settings.sfxVolume]);

  useEffect(() => {
    setMusicVolume(settings.musicVolume);
  }, [settings.musicVolume]);

  useEffect(() => {
    setSfxVolume(initial.current.settings.sfxVolume);
    setMusicVolume(initial.current.settings.musicVolume);
    return attachMusicLifecycle();
  }, []);

  // Keep peak All-Time Worth monotonically updated across all bankroll changes
  // (blackjack, video poker, tournaments, rebates) without inflating on Dignity Top-Ups.
  useEffect(() => {
    const totalWorth = Math.round((bankroll + profile.creditsRedeemed) * 10) / 10;
    if (totalWorth > profile.peakWorth) {
      setProfile((p) => {
        const nextPeak = Math.max(p.peakWorth, Math.round((bankroll + p.creditsRedeemed) * 10) / 10);
        return nextPeak > p.peakWorth ? { ...p, peakWorth: nextPeak } : p;
      });
    }
  }, [bankroll, profile.creditsRedeemed, profile.peakWorth]);

  // Persist on every state change (retains credit balances, screen name, unlocked themes, settings)
  useEffect(() => {
    savePersisted({
      bankroll,
      rebate: JSON.stringify(rebateRef.current),
      settings,
      profile,
    });
  }, [bankroll, settings, profile, screen, rebateTick]);

  const buildLeaderboardPayload = useCallback((): SyncScoreRequest | null => {
    const p = profileRef.current;
    if (!p.onboarded || !p.screenName || !p.playerId || !p.leaderboardToken) return null;
    const curBank = bankrollRef.current;
    const allTimeWorth = Math.max(
      p.peakWorth,
      Math.round((curBank + p.creditsRedeemed) * 10) / 10,
    );
    return {
      playerId: p.playerId,
      editToken: p.leaderboardToken,
      screenName: p.screenName,
      currentCredits: curBank,
      allTimeWorth,
      rewardsClaimed: p.rewardsClaimed,
      handsPlayed: p.handsPlayed,
    };
  }, []);

  const syncLeaderboardNow = useCallback(
    async (opts?: { force?: boolean; keepalive?: boolean }): Promise<void> => {
      if (!canLeaderboard || !settingsRef.current.leaderboardOptIn) return;
      const payload = buildLeaderboardPayload();
      if (!payload) return;
      const sig = `${payload.screenName}|${payload.currentCredits}|${payload.allTimeWorth}|${payload.rewardsClaimed}|${payload.handsPlayed}`;
      if (!opts?.force && sig === lastSyncedSigRef.current) return;

      if (opts?.keepalive) {
        try {
          await syncLeaderboardScore(payload, { keepalive: true });
          lastSyncedSigRef.current = sig;
        } catch {
          // Best-effort unload flush; ignore transient errors.
        }
        return;
      }

      if (syncInFlightRef.current) {
        await syncInFlightRef.current;
      }

      // Re-check latest payload after awaiting any prior request.
      const latest = buildLeaderboardPayload();
      if (!latest || !settingsRef.current.leaderboardOptIn) return;
      const latestSig = `${latest.screenName}|${latest.currentCredits}|${latest.allTimeWorth}|${latest.rewardsClaimed}|${latest.handsPlayed}`;
      if (!opts?.force && latestSig === lastSyncedSigRef.current) return;

      const task = (async () => {
        try {
          const res = await syncLeaderboardScore(latest);
          lastSyncAtRef.current = Date.now();
          if (!res.throttled) {
            lastSyncedSigRef.current = latestSig;
            lastSyncedMetaRef.current = {
              name: latest.screenName,
              rewards: latest.rewardsClaimed,
            };
          }
          updateLbSummary({ rank: res.rank, totalPlayers: res.totalPlayers });
        } catch {
          // Non-blocking background sync — modal surfaces errors explicitly when opened.
        }
      })();

      syncInFlightRef.current = task;
      try {
        await task;
      } finally {
        if (syncInFlightRef.current === task) syncInFlightRef.current = null;
      }
    },
    [buildLeaderboardPayload, canLeaderboard, updateLbSummary],
  );

  // Automatic throttled background sync (immediate on initial registration, renames, and prizes).
  useEffect(() => {
    if (!canLeaderboard || !settings.leaderboardOptIn || !profile.onboarded || !profile.screenName) {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      return;
    }

    const allTimeWorth = Math.max(
      profile.peakWorth,
      Math.round((bankroll + profile.creditsRedeemed) * 10) / 10,
    );
    const sig = `${profile.screenName}|${bankroll}|${allTimeWorth}|${profile.rewardsClaimed}|${profile.handsPlayed}`;
    if (sig === lastSyncedSigRef.current) return;

    const isInitialOrMilestone =
      lastSyncedSigRef.current === '' ||
      profile.screenName !== lastSyncedMetaRef.current.name ||
      profile.rewardsClaimed !== lastSyncedMetaRef.current.rewards;

    const elapsed = Date.now() - lastSyncAtRef.current;
    const delayMs = isInitialOrMilestone ? 200 : Math.max(1500, 8000 - elapsed);

    if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      void syncLeaderboardNow();
    }, delayMs);

    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [
    bankroll,
    canLeaderboard,
    profile.creditsRedeemed,
    profile.handsPlayed,
    profile.onboarded,
    profile.peakWorth,
    profile.rewardsClaimed,
    profile.screenName,
    settings.leaderboardOptIn,
    syncLeaderboardNow,
  ]);

  // Flush unsynced balance on tab close / hide so a final winning streak isn't lost.
  useEffect(() => {
    if (!canLeaderboard) return;
    function flushOnHide() {
      void syncLeaderboardNow({ keepalive: true });
    }
    window.addEventListener('pagehide', flushOnHide);
    return () => window.removeEventListener('pagehide', flushOnHide);
  }, [canLeaderboard, syncLeaderboardNow]);

  const showTease = useCallback((text: string) => {
    setTeaseToast(text);
    if (teaseTimerRef.current !== null) window.clearTimeout(teaseTimerRef.current);
    teaseTimerRef.current = window.setTimeout(() => {
      setTeaseToast(null);
      teaseTimerRef.current = null;
    }, 6500);
  }, []);

  const celebrate = useCallback((tier: WinTier, title: string, amountText?: string) => {
    celIdRef.current += 1;
    setCelebration({ id: celIdRef.current, tier, title, amountText });
    if (celTimerRef.current !== null) window.clearTimeout(celTimerRef.current);
    const dur = tier === 'mega' ? 2800 : tier === 'big' ? 2100 : tier === 'medium' ? 1650 : 1200;
    celTimerRef.current = window.setTimeout(() => {
      setCelebration(null);
      celTimerRef.current = null;
    }, dur);
  }, []);

  // Clear snooze if bankroll drops back below the credit goal so re-crossing celebrates cleanly.
  useEffect(() => {
    if (bankroll < profile.goalCredits && snoozedRewardRef.current === profile.rewardsClaimed) {
      snoozedRewardRef.current = -1;
    }
  }, [bankroll, profile.goalCredits, profile.rewardsClaimed]);

  // Auto-open the Grand Prize Ceremony when player crosses their credit goal,
  // or resume the Benevolence Family Finale if all 5 rewards were claimed before seeing it.
  useEffect(() => {
    if (showOnboarding || prizeModalMode !== null || screen === 'tournament') return;
    if (profile.rewardsClaimed >= TOTAL_REWARDS && !profile.familyFinaleSeen) {
      sfx.megaWin();
      setPrizeModalMode('family-finale');
      return;
    }
    if (
      profile.rewardsClaimed < TOTAL_REWARDS &&
      bankroll >= profile.goalCredits &&
      snoozedRewardRef.current !== profile.rewardsClaimed
    ) {
      const delayMs = aiMilestoneStopRef.current ? 1500 : 900;
      const t = window.setTimeout(() => {
        aiMilestoneStopRef.current = false;
        sfx.megaWin();
        celebrate('mega', 'ULTIMATE SELF-WORTH ACHIEVED!', `${fmt(bankrollRef.current)} CR`);
        setPrizeModalMode('redeem');
      }, delayMs);
      return () => window.clearTimeout(t);
    }
  }, [
    bankroll,
    profile.goalCredits,
    profile.rewardsClaimed,
    profile.familyFinaleSeen,
    showOnboarding,
    prizeModalMode,
    screen,
    celebrate,
  ]);

  function adjust(delta: number) {
    setBankroll((b) => {
      const next = Math.max(0, Math.round((b + delta) * 10) / 10);
      bankrollRef.current = next;
      return next;
    });
  }

  function record(net: number): PlayRecorded {
    const rec = recordPlay(rebateRef.current, net);
    setRebateTick((t) => t + 1);

    // Track hands played & trigger milestone / periodic BCC prize teases
    const curProf = profileRef.current;
    const nextHands = curProf.handsPlayed + 1;
    const curBank = bankrollRef.current;
    const span = Math.max(1, curProf.goalCredits - START_BANKROLL);
    const pct = Math.max(0, Math.min(100, Math.floor(((curBank - START_BANKROLL) / span) * 100)));

    let firedMilestone = 0;
    if (curProf.rewardsClaimed < TOTAL_REWARDS) {
      for (const m of [25, 50, 75, 90]) {
        if (pct >= m && curProf.lastMilestonePct < m) {
          firedMilestone = m;
        }
      }
    }

    if (firedMilestone > 0) {
      setProfile((p) => ({
        ...p,
        handsPlayed: nextHands,
        lastMilestonePct: Math.max(p.lastMilestonePct, firedMilestone),
      }));
      sfx.tease();
      showTease(
        buildTeaseAnnouncement(
          curProf.screenName,
          curBank,
          curProf.goalCredits,
          curProf.rewardsClaimed,
          firedMilestone,
        ),
      );
    } else {
      setProfile((p) => ({ ...p, handsPlayed: nextHands }));
      if (nextHands > 0 && nextHands % 10 === 0 && curBank < curProf.goalCredits) {
        sfx.tease();
        showTease(
          buildTeaseAnnouncement(
            curProf.screenName,
            curBank,
            curProf.goalCredits,
            curProf.rewardsClaimed,
          ),
        );
      }
    }

    return rec;
  }

  function updateSettings(patch: Partial<Settings>) {
    const turningOffLeaderboard =
      patch.leaderboardOptIn === false && settingsRef.current.leaderboardOptIn;
    const turningOnLeaderboard =
      patch.leaderboardOptIn === true && !settingsRef.current.leaderboardOptIn;

    setSettings((s) => {
      const next = { ...s, ...patch };
      settingsRef.current = next;
      return next;
    });

    if (turningOffLeaderboard) {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      lastSyncedSigRef.current = '';
      updateLbSummary(null);
      if (canLeaderboard && profileRef.current.playerId && profileRef.current.leaderboardToken) {
        void removeFromLeaderboard({
          playerId: profileRef.current.playerId,
          editToken: profileRef.current.leaderboardToken,
        }).catch(() => {});
      }
    } else if (turningOnLeaderboard) {
      lastSyncedSigRef.current = '';
      void syncLeaderboardNow({ force: true });
    }
  }

  function updateScreenName(nextName: string) {
    const clean = nextName.trim().slice(0, 20);
    if (!clean) return;
    setProfile((p) => ({ ...p, screenName: clean, onboarded: true }));
  }

  function handleOnboardingComplete(screenName: string) {
    setProfile((p) => ({ ...p, screenName, onboarded: true }));
    setShowOnboarding(false);
    if (inviteRoom) {
      setScreen('tournament');
    } else {
      celebrate('medium', `WELCOME, ${screenName.toUpperCase()}!`, `${fmt(bankroll)} CR`);
    }
  }

  function handlePrizeRedeem(themeId: ThemeId, equipNow: boolean, _viaResort: boolean) {
    // Either choice costs accumulated credits and returns the player to START_BANKROLL (500 CR),
    // resets the goal to the original GOAL_CREDITS, and unlocks the chosen theme!
    // Preserve redeemed credits toward All-Time Worth so claiming prizes never erases leaderboard legacy.
    const spentCredits = Math.max(0, Math.round((bankrollRef.current - START_BANKROLL) * 10) / 10);
    setBankroll(START_BANKROLL);
    bankrollRef.current = START_BANKROLL;
    snoozedRewardRef.current = -1;
    setProfile((p) => {
      const unlocked = p.unlockedThemes.includes(themeId)
        ? p.unlockedThemes
        : [...p.unlockedThemes, themeId];
      const nextRedeemed = Math.round((p.creditsRedeemed + spentCredits) * 10) / 10;
      const nextPeak = Math.max(p.peakWorth, Math.round((START_BANKROLL + nextRedeemed) * 10) / 10);
      return {
        ...p,
        rewardsClaimed: Math.min(TOTAL_REWARDS, p.rewardsClaimed + 1),
        goalCredits: GOAL_CREDITS,
        creditsRedeemed: nextRedeemed,
        peakWorth: nextPeak,
        unlockedThemes: unlocked,
        lastMilestonePct: 0,
      };
    });
    if (equipNow) {
      setSettings((s) => ({ ...s, theme: themeId }));
    }
    celebrate('mega', 'NEW THEME UNLOCKED!', 'GOAL RESET · NEXT PRIZE EVEN HUGER!');
  }

  function handleFinishFamilyFinale() {
    setProfile((p) => ({ ...p, familyFinaleSeen: true }));
    setPrizeModalMode(null);
    celebrate('mega', 'BENEVOLENCE FAMILY™ MEMBER', 'ALL 7 THEMES UNLOCKED!');
  }

  const handleTournamentPayout = useCallback(
    (matchKey: string, amount: number, outcome: 'win' | 'lose' | 'draw') => {
      if (amount <= 0) return;
      if (profileRef.current.claimedTournaments.includes(matchKey)) return;
      setProfile((p) => ({
        ...p,
        claimedTournaments: [...p.claimedTournaments, matchKey].slice(-50),
      }));
      adjust(amount);
      if (outcome === 'win') {
        sfx.bigWin();
        celebrate('big', 'TOURNAMENT CHAMPION PRIZE!', `+${fmt(amount)} CR`);
      } else if (outcome === 'draw') {
        sfx.mediumWin();
        celebrate('medium', 'TOURNAMENT DRAW PRIZE!', `+${fmt(amount)} CR`);
      } else {
        sfx.win();
        celebrate('medium', 'RUNNER-UP BENEVOLENCE PAYOUT!', `+${fmt(amount)} CR`);
      }
    },
    [celebrate],
  );

  // Capture-phase modal/hotkey guard: while any modal is open, swallow machine hotkeys
  const anyModalOpen =
    showLegend ||
    showSettings ||
    showLeaderboard ||
    showOnboarding ||
    prizeModalMode !== null ||
    aiModal !== null;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      ) {
        return;
      }
      if (e.key === '?' && !showOnboarding && prizeModalMode === null && aiModal === null) {
        e.preventDefault();
        e.stopPropagation();
        sfx.click();
        setShowLegend((v) => !v);
        return;
      }
      if (anyModalOpen) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          if (aiModal !== null) {
            sfx.click();
            setAiModal(null);
          } else if (showLegend) {
            sfx.click();
            setShowLegend(false);
          } else if (showLeaderboard) {
            sfx.click();
            setShowLeaderboard(false);
          } else if (showSettings) {
            sfx.click();
            setShowSettings(false);
          }
        } else if (e.key === 'Enter' && aiModal !== null) {
          if (aiModal.onConfirm) {
            aiModal.onConfirm();
          } else if (aiModal.mode === 'info') {
            sfx.click();
            setAiModal(null);
          }
        }
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [anyModalOpen, aiModal, showLegend, showLeaderboard, showSettings, showOnboarding, prizeModalMode]);

  const tier = getSelfWorthTier(bankroll, profile.goalCredits, profile.rewardsClaimed);
  const hype = getPrizeHype(profile.rewardsClaimed);
  const allWon = profile.rewardsClaimed >= TOTAL_REWARDS;
  const readyToClaim = !allWon && bankroll >= profile.goalCredits;
  const milestoneReached = shouldStopForMilestone(
    bankroll,
    profile.goalCredits,
    profile.rewardsClaimed,
    profile.familyFinaleSeen,
  );

  const handleRequestAiIntro = useCallback(
    (mode: AiGame | 'info', onConfirm?: () => void) => {
      sfx.click();
      setAiModal({
        mode,
        onConfirm: onConfirm
          ? () => {
              setProfile((p) => (p.aiIntroSeen ? p : { ...p, aiIntroSeen: true }));
              setAiModal(null);
              onConfirm();
            }
          : undefined,
      });
    },
    [],
  );

  const handleAiMilestoneReached = useCallback(
    (handsPlayedByAi: number) => {
      snoozedRewardRef.current = -1;
      aiMilestoneStopRef.current = true;
      setAiDeliveredHands(Math.max(1, handsPlayedByAi));
      showTease(
        buildMilestoneHandoffMessage(
          profileRef.current.screenName,
          profileRef.current.goalCredits,
          profileRef.current.rewardsClaimed,
          handsPlayedByAi,
        ),
      );
    },
    [showTease],
  );

  const handleAutoStartConsumed = useCallback(() => {
    setPendingAutoPlay(false);
  }, []);

  function handleOpenAiFromFloor() {
    if (milestoneReached && !allWon) {
      showTease(buildAlreadyAtMilestoneMessage(profile.screenName, profile.rewardsClaimed));
      sfx.megaWin();
      setPrizeModalMode('redeem');
      return;
    }
    sfx.click();
    setAiModal({ mode: 'floor' });
  }

  function handleLaunchAiFromFloor(game: AiGame) {
    setProfile((p) => (p.aiIntroSeen ? p : { ...p, aiIntroSeen: true }));
    setAiModal(null);
    setPendingAutoPlay(true);
    setScreen(game);
  }

  const machineProps = {
    bankroll,
    screenName: profile.screenName,
    goalCredits: profile.goalCredits,
    rewardsClaimed: profile.rewardsClaimed,
    milestoneReached,
    overlayPaused: anyModalOpen,
    aiIntroSeen: profile.aiIntroSeen,
    autoStartAi: pendingAutoPlay,
    onAutoStartConsumed: handleAutoStartConsumed,
    onRequestAiIntro: handleRequestAiIntro,
    onAiMilestoneReached: handleAiMilestoneReached,
    onOpenPrize: () => {
      sfx.megaWin();
      setPrizeModalMode(allWon ? 'family-finale' : 'redeem');
    },
    showNotice: showTease,
    adjust,
    recordPlay: record,
    celebrate,
    rebate: rebateRef.current,
    settings,
    onExit: () => {
      sfx.click();
      setPendingAutoPlay(false);
      setScreen('floor');
    },
  };

  return (
    <div className="app">
      <header className="app-bar">
        <div className="app-brand">
          <span className="app-brand-crown" aria-hidden="true">
            👑
          </span>
          <span className="app-brand-name">BCC</span>
        </div>

        {profile.screenName && (
          <div className="app-worth-pill" title={`${tier.label} — ${tier.subtitle}`}>
            <span className="app-worth-badge">{tier.badge}</span>
            <span className="app-worth-name">{profile.screenName}</span>
            <span className="app-worth-tier">{tier.label}</span>
          </div>
        )}

        {screen !== 'floor' && screen !== 'tournament' && (
          <RebateMeter rebate={rebateRef.current} />
        )}

        <div className="app-bar-right">
          {readyToClaim ? (
            <button
              className="btn btn-primary btn-small header-claim-btn"
              onClick={() => {
                sfx.megaWin();
                setPrizeModalMode('redeem');
              }}
            >
              🎁 CLAIM {hype.shortLabel}!
            </button>
          ) : !allWon ? (
            <div
              className="header-goal-chip"
              title={`Goal: ${fmt(profile.goalCredits)} CR for ${hype.headline}`}
            >
              <div className="header-goal-top">
                <span>🎯 GOAL</span>
                <b>
                  {fmt(bankroll)} / {fmt(profile.goalCredits)}
                </b>
              </div>
              <div className="header-goal-track">
                <div
                  className="header-goal-fill"
                  style={{ width: `${Math.round(tier.progress * 100)}%` }}
                />
              </div>
            </div>
          ) : (
            <button
              className="btn btn-ghost btn-small header-family-chip"
              onClick={() => {
                sfx.click();
                setPrizeModalMode('family-finale');
              }}
              title="View your Official Benevolence Family Certificate"
            >
              👑 FAMILY MEMBER
            </button>
          )}

          <div className="app-bankroll" key={Math.floor(bankroll)}>
            {fmt(bankroll)} CR
          </div>

          {canLeaderboard && (
            <button
              className="btn btn-ghost btn-small header-lb-btn"
              title="The Official Self-Worth Index™ Leaderboard (L)"
              onClick={() => {
                sfx.click();
                setShowLeaderboard(true);
              }}
            >
              <span>🏆</span>
              {lbSummary && settings.leaderboardOptIn && (
                <span className="header-lb-rank">#{lbSummary.rank}</span>
              )}
            </button>
          )}

          <button
            className="btn btn-ghost btn-icon"
            title="Hotkeys (?)"
            onClick={() => {
              sfx.click();
              setShowLegend(true);
            }}
          >
            ⌨
          </button>
          <button
            className="btn btn-ghost btn-icon"
            title="Settings, Audio & Themes"
            onClick={() => {
              sfx.click();
              setShowSettings((v) => !v);
            }}
          >
            ⚙
          </button>
        </div>
      </header>

      {teaseToast && (
        <div
          className="bcc-tease-toast"
          role="status"
          onClick={() => setTeaseToast(null)}
          title="Click to dismiss"
        >
          {teaseToast}
        </div>
      )}

      {screen === 'floor' && (
        <Floor
          bankroll={bankroll}
          rebate={rebateRef.current}
          profile={profile}
          lbSummary={lbSummary}
          leaderboardOptIn={settings.leaderboardOptIn}
          onEnterBlackjack={() => {
            sfx.chip();
            setScreen('blackjack');
          }}
          onEnterVideoPoker={() => {
            sfx.chip();
            setScreen('videopoker');
          }}
          onEnterTournament={() => {
            sfx.chip();
            setScreen('tournament');
          }}
          onOpenLeaderboard={() => {
            sfx.click();
            setShowLeaderboard(true);
          }}
          onOpenAiAutoPlay={handleOpenAiFromFloor}
          onRefill={() => {
            sfx.win();
            setBankroll(START_BANKROLL);
            celebrate('small', 'BCC DIGNITY TOP-UP!', `+${fmt(START_BANKROLL)} CR`);
          }}
          onOpenPrize={() => {
            sfx.megaWin();
            setPrizeModalMode('redeem');
          }}
          onOpenCertificate={() => {
            sfx.click();
            setPrizeModalMode('family-finale');
          }}
          onOpenSettings={() => {
            sfx.click();
            setShowSettings(true);
          }}
        />
      )}
      {screen === 'blackjack' && <BlackjackTable {...machineProps} />}
      {screen === 'videopoker' && <VideoPoker {...machineProps} />}
      {screen === 'tournament' && (
        <Tournament
          screenName={profile.screenName}
          onUpdateName={updateScreenName}
          onTournamentPayout={handleTournamentPayout}
          celebrate={celebrate}
          initialRoom={inviteRoom ?? undefined}
          turbo={settings.turbo}
          onExit={() => {
            sfx.click();
            setScreen('floor');
          }}
        />
      )}

      {showOnboarding && (
        <OnboardingModal
          initialName={profile.screenName}
          isReplay={profile.onboarded}
          inviteRoom={inviteRoom}
          onComplete={handleOnboardingComplete}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          screenName={profile.screenName}
          bankroll={bankroll}
          unlockedThemes={profile.unlockedThemes}
          rewardsClaimed={profile.rewardsClaimed}
          onUpdateSettings={updateSettings}
          onUpdateName={updateScreenName}
          onResetRebate={() => {
            rebateRef.current = makeRebateState();
            setRebateTick((t) => t + 1);
            sfx.click();
          }}
          onTopUp={() => {
            if (bankroll < START_BANKROLL) {
              setBankroll(START_BANKROLL);
              sfx.win();
            }
          }}
          onShowIntro={() => {
            setShowSettings(false);
            setShowOnboarding(true);
          }}
          onShowCertificate={() => {
            setShowSettings(false);
            setPrizeModalMode('family-finale');
          }}
          onClose={() => {
            sfx.click();
            setShowSettings(false);
          }}
        />
      )}

      {prizeModalMode && (
        <PrizeCeremonyModal
          mode={prizeModalMode}
          screenName={profile.screenName}
          bankroll={bankroll}
          goalCredits={profile.goalCredits}
          rewardsClaimed={profile.rewardsClaimed}
          unlockedThemes={profile.unlockedThemes}
          aiDeliveredHands={aiDeliveredHands}
          onRedeem={(themeId, equipNow, viaResort) => {
            setAiDeliveredHands(0);
            handlePrizeRedeem(themeId, equipNow, viaResort);
          }}
          onFinishFinale={() => {
            setAiDeliveredHands(0);
            handleFinishFamilyFinale();
          }}
          onDismiss={() => {
            if (prizeModalMode === 'redeem' && bankrollRef.current >= profileRef.current.goalCredits) {
              snoozedRewardRef.current = profileRef.current.rewardsClaimed;
            }
            setAiDeliveredHands(0);
            setPrizeModalMode(null);
          }}
        />
      )}

      {aiModal && (
        <AiTakeoverModal
          mode={aiModal.mode}
          screenName={profile.screenName}
          bankroll={bankroll}
          goalCredits={profile.goalCredits}
          rewardsClaimed={profile.rewardsClaimed}
          onLaunchGame={handleLaunchAiFromFloor}
          onConfirmCurrent={aiModal.onConfirm}
          onClose={() => setAiModal(null)}
        />
      )}

      {showLeaderboard && canLeaderboard && (
        <LeaderboardModal
          playerId={profile.playerId}
          screenName={profile.screenName}
          bankroll={bankroll}
          allTimeWorth={Math.max(
            profile.peakWorth,
            Math.round((bankroll + profile.creditsRedeemed) * 10) / 10,
          )}
          rewardsClaimed={profile.rewardsClaimed}
          optIn={settings.leaderboardOptIn}
          onSyncNow={() => syncLeaderboardNow()}
          onEnableOptIn={() => updateSettings({ leaderboardOptIn: true })}
          onStandingUpdate={updateLbSummary}
          onClose={() => {
            sfx.click();
            setShowLeaderboard(false);
          }}
        />
      )}

      {showLegend && <HotkeyLegend onClose={() => setShowLegend(false)} />}

      <WinCelebration
        event={celebration}
        hideCallout={prizeModalMode !== null || showOnboarding || aiModal !== null}
      />

      <footer className="app-footer">
        Benevolence Casino Corporation · fictional credits · zero real wagering · genuine +EV math
        verified by simulation
      </footer>
    </div>
  );
}
