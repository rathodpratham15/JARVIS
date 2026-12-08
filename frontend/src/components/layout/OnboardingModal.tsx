import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CloudSun,
  Contact,
  Loader2,
  Mail,
  Monitor,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PERSONALITIES, useAppContext } from '../../hooks/useAppContext';
import { api, decodeJwtPayload, STORAGE_KEYS } from '../../lib/api';

const USE_CASES = [
  'Personal productivity & daily briefings',
  'Software engineering & DevOps',
  'Executive research & networking',
  'Smart home & desktop automation',
];

export function OnboardingModal() {
  const {
    onboardingOpen,
    setOnboardingOpen,
    user,
    setUser,
    settings,
    updateSettings,
    wearableMode,
    setWearableMode,
    openSettingsModal,
  } = useAppContext();

  const [step, setStep] = useState<number>(1);
  const [displayName, setDisplayName] = useState('');
  const [useCase, setUseCase] = useState(USE_CASES[0]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!onboardingOpen) return;
    const jwt = decodeJwtPayload(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN));
    const savedStep = user?.onboarding_step ?? jwt?.onboarding_step ?? 1;
    const clamped = Math.max(1, Math.min(savedStep, 3));
    setStep(clamped);
    setDisplayName(user?.display_name || user?.username || '');
    setUseCase(user?.use_case || USE_CASES[0]);
  }, [onboardingOpen, user?.display_name, user?.username, user?.use_case, user?.onboarding_step]);

  if (!onboardingOpen) return null;

  const handleSkip = async () => {
    setSaving(true);
    try {
      // Mark onboarding complete so the modal never re-appears on next login.
      // Pass whatever name we already have so the backend doesn't reject the call.
      const fallbackName = user?.display_name || user?.username || '';
      const res = await api.updateUserProfile({
        ...(fallbackName ? { display_name: fallbackName } : {}),
        onboarding_complete: true,
        onboarding_step: step,
      });
      if (res.user) setUser(res.user);
      else if (user) setUser({ ...user, onboarding_step: step, onboarding_complete: true });
    } catch {
      // Non-fatal — still close the modal
    } finally {
      setSaving(false);
      setOnboardingOpen(false);
    }
  };

  const handleNextStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const name = displayName.trim() || user?.username || 'User';
      const [first, ...rest] = name.split(/\s+/);
      const res = await api.updateOnboardingStep(2, {
        first_name: first,
        last_name: rest.join(' '),
        use_case: useCase,
      });
      if (res.user) {
        setUser({ ...res.user, display_name: res.user.display_name || name });
      } else if (user) {
        setUser({ ...user, display_name: name, use_case: useCase, onboarding_step: 2 });
      }
      setStep(2);
    } catch {
      toast.error('Unable to save profile details.');
    } finally {
      setSaving(false);
    }
  };

  const handleNextStep2 = async () => {
    setSaving(true);
    try {
      const res = await api.updateOnboardingStep(3);
      if (res.user) {
        setUser(res.user);
      } else if (user) {
        setUser({ ...user, onboarding_step: 3 });
      }
      setStep(3);
    } catch {
      toast.error('Unable to save onboarding progress.');
    } finally {
      setSaving(false);
    }
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      const res = await api.updateUserProfile({
        display_name: displayName.trim() || user?.display_name || user?.username || 'User',
        use_case: useCase,
        onboarding_complete: true,
        onboarding_step: 3,
      });
      setUser(res.user);
      toast.success('JARVIS setup complete.');
      setOnboardingOpen(false);
    } catch {
      toast.error('Failed to finalize setup.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="JARVIS onboarding"
      onClick={handleSkip}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-6 space-y-5"
      >
        {/* Header + Progress */}
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#3b82f6]" />
              <span className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                Step {step} of 3
              </span>
            </div>
            <h2 className="text-lg font-semibold">
              {step === 1
                ? 'Personalize your JARVIS profile'
                : step === 2
                  ? 'Tune voice & personality'
                  : 'What JARVIS can do for you'}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleSkip}
            aria-label="Close onboarding"
            className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full ${
                idx <= step ? 'bg-[#3b82f6]' : 'bg-black/10 dark:bg-white/10'
              }`}
            />
          ))}
        </div>

        {/* Step 1: Profile */}
        {step === 1 && (
          <form onSubmit={handleNextStep1} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                Display name
              </label>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="How should JARVIS address you?"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-[#f4f4f4] dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                Primary focus
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {USE_CASES.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setUseCase(opt)}
                    className={`p-3 rounded-xl text-left text-xs border transition-colors ${
                      useCase === opt
                        ? 'border-[#3b82f6] bg-[#3b82f6]/10 text-[#0d0d0d] dark:text-[#ececec] font-medium'
                        : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-[#404040] dark:text-[#d4d4d4]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleSkip}
                className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b] hover:underline"
              >
                Skip for now
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}

        {/* Step 2: Preferences */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                Default personality
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PERSONALITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => updateSettings({ personality: p })}
                    className={`px-3 py-2 rounded-xl text-xs font-medium border ${
                      settings.personality === p
                        ? 'border-[#3b82f6] bg-[#3b82f6]/10 text-[#3b82f6]'
                        : 'border-black/10 dark:border-white/10 text-[#404040] dark:text-[#d4d4d4]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#f4f4f4] dark:bg-[#212121] flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Wearable mode</p>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Limit replies to 1–2 plain-text sentences ideal for audio &amp; glasses.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={wearableMode}
                onClick={() => setWearableMode(!wearableMode)}
                className={`w-11 h-6 rounded-full p-0.5 shrink-0 ${
                  wearableMode ? 'bg-[#3b82f6]' : 'bg-black/20 dark:bg-white/20'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    wearableMode ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#f4f4f4] dark:bg-[#212121] flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Connect Workspace &amp; Services</p>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Link Google (Gmail, Calendar, Drive, Contacts), Spotify, or Home Assistant anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOnboardingOpen(false);
                  openSettingsModal('integrations');
                }}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
              >
                Open Integrations
              </button>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleSkip}
                className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b] hover:underline"
              >
                Skip for now
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-4 py-2 rounded-full text-xs font-medium border border-black/15 dark:border-white/15"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleNextStep2}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Capabilities */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-[#f4f4f4] dark:bg-[#212121] space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Mail className="w-4 h-4 text-[#3b82f6]" />
                  <span>Workspace &amp; Mail</span>
                </div>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Read and send Gmail, manage Google Calendar events, and browse Drive with confirmation gates.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#f4f4f4] dark:bg-[#212121] space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Contact className="w-4 h-4 text-[#3b82f6]" />
                  <span>Contacts lookup</span>
                </div>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Instant Google Contacts lookup, address book management, and event face-scan discoveries.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#f4f4f4] dark:bg-[#212121] space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <CloudSun className="w-4 h-4 text-[#3b82f6]" />
                  <span>Air-quality &amp; weather</span>
                </div>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Real-time air-quality (AQI), weather forecasts, directions, timers, and scheduled briefings.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#f4f4f4] dark:bg-[#212121] space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Monitor className="w-4 h-4 text-[#3b82f6]" />
                  <span>Agents &amp; Computer Use</span>
                </div>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Dispatch background research agents or run human-approved desktop automation safely.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleSkip}
                className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b] hover:underline"
              >
                Skip for now
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-4 py-2 rounded-full text-xs font-medium border border-black/15 dark:border-white/15"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleFinish}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>Finish setup</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
