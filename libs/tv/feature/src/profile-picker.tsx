import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
    asName,
    TvDialog,
    backspaceEdits,
    restoreFocus,
} from '@iptvnator/tv/ui';
import { isBackKey } from '@iptvnator/tv/util';
import { ProfileCheckpointError } from '@iptvnator/tv/data-access';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';
import type { ProfileSession } from './profile-session';

type ProfilePickerProps = { session: ProfileSession; recover?: () => void };

export function ProfilePicker({ session, recover }: ProfilePickerProps) {
    const [choice, setChoice] = useState<ServerProfile>();
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [opening, setOpening] = useState<ServerProfile>();
    const [error, setError] = useState('');
    const controller = useRef<AbortController>();
    const field = useRef<HTMLInputElement>(null);
    useEffect(() => () => controller.current?.abort(), []);
    useLayoutEffect(() => {
        if (choice && !busy) field.current?.focus();
    }, [choice, busy]);
    useLayoutEffect(() => {
        if (!choice && !busy && !session.listing) restorePickerCard(session);
    }, [session.profiles, session.listing, choice, busy]);
    function close() {
        controller.current?.abort();
        setPin('');
        session.closePicker();
    }
    useLayoutEffect(() => {
        const back = (event: KeyboardEvent) => {
            if (!isBackKey(event) || backspaceEdits(event)) return;
            // The disabled submit/card can lose focus to the body. Back still
            // belongs to the open picker, never to the underlying TV view.
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) close();
        };
        document.addEventListener('keydown', back, true);
        return () => document.removeEventListener('keydown', back, true);
    });
    async function confirm(profile: ServerProfile, value: string) {
        if (controller.current || busy || profile.kids) return;
        const abort = new AbortController();
        controller.current = abort;
        setBusy(true);
        setOpening(profile);
        setPin('');
        setError('');
        try {
            await session.select(profile.id, value, abort.signal);
        } catch (failure) {
            if (!abort.signal.aborted)
                setError(
                    failure instanceof ProfileCheckpointError
                        ? failure.message
                        : 'Could not open profile. Check the PIN or try again.'
                );
        } finally {
            if (controller.current === abort) controller.current = undefined;
            if (!abort.signal.aborted) {
                setPin('');
                setBusy(false);
                setOpening(undefined);
            }
        }
    }
    function choose(profile: ServerProfile) {
        if (controller.current || busy || profile.kids) return;
        if (!profile.hasPin && session.reselectCurrent?.(profile.id)) return;
        setError('');
        setPin('');
        if (profile.hasPin) setChoice(profile);
        else void confirm(profile, '');
    }
    return (
        <TvDialog
            title="Who's watching?"
            close={close}
            className={`profile-picker${busy ? ' profile-picker-busy' : ''}`}
        >
            {session.listing && <ProfileLoading />}
            {choice ? (
                <form
                    class="profile-pin-form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void confirm(choice, pin);
                    }}
                >
                    <h3 class="profile-pin-name">{asName(choice.name)}</h3>
                    <label>
                        Profile PIN
                        <input
                            ref={field}
                            data-focus="profile:pin"
                            type="password"
                            inputMode="numeric"
                            maxLength={8}
                            value={pin}
                            onInput={(event) =>
                                setPin(event.currentTarget.value)
                            }
                            readOnly={busy}
                        />
                    </label>
                    <div class="filters">
                        <button
                            disabled={!busy && !/^[0-9]{4,8}$/.test(pin)}
                            aria-disabled={busy || !/^[0-9]{4,8}$/.test(pin)}
                            aria-label="Unlock profile"
                            type="submit"
                        >
                            Unlock
                        </button>
                        <button
                            disabled={busy}
                            aria-label="Choose another profile"
                            type="button"
                            onClick={() => {
                                setChoice(undefined);
                                setPin('');
                                setError('');
                            }}
                        >
                            Back
                        </button>
                    </div>
                </form>
            ) : (
                <>
                    {session.profiles ? (
                        <ProfileCards
                            profiles={session.profiles.profiles}
                            busy={busy}
                            opening={opening}
                            choose={choose}
                        />
                    ) : !session.listing ? (
                        <p class="profile-status" role="status">
                            Server profiles are unavailable.
                        </p>
                    ) : null}
                </>
            )}
            <ProfileFeedback
                busy={busy}
                opening={opening}
                error={error}
                session={session}
                recover={recover}
            />
        </TvDialog>
    );
}

function restorePickerCard(session: ProfileSession) {
    const cardFocused = () =>
        !!document.activeElement?.closest('.profile-card');
    const first = session.profiles?.profiles.find((profile) => !profile.kids);
    if (!first || cardFocused()) return;
    restoreFocus(
        `profile:${first.id}`,
        '',
        undefined,
        () =>
            !!document.querySelector('.profile-picker .profile-card') &&
            !cardFocused()
    );
}

function ProfileLoading() {
    return (
        <p class="profile-status" role="status">
            Loading profiles…
        </p>
    );
}

function ProfileCards({
    profiles,
    busy,
    opening,
    choose,
}: {
    profiles: ServerProfile[];
    busy: boolean;
    opening?: ServerProfile;
    choose: (profile: ServerProfile) => void;
}) {
    const initial = profiles.find((profile) => !profile.kids);
    return (
        <div class="profile-cards">
            {profiles.map((profile) => (
                <button
                    key={profile.id}
                    class={`profile-card${opening?.id === profile.id ? ' profile-card-pending' : ''}`}
                    aria-label={
                        profile.name +
                        (profile.kids
                            ? ', not available on this TV'
                            : profile.hasPin
                              ? ', PIN required'
                              : '')
                    }
                    data-focus={`profile:${profile.id}`}
                    data-dialog-initial={
                        profile.id === initial?.id ? '' : undefined
                    }
                    disabled={
                        profile.kids || (busy && opening?.id !== profile.id)
                    }
                    aria-disabled={busy || profile.kids}
                    aria-busy={opening?.id === profile.id || undefined}
                    onClick={(event) => {
                        if (busy || profile.kids) return;
                        event.currentTarget.focus();
                        choose(profile);
                    }}
                >
                    <span
                        class="profile-avatar"
                        style={{
                            backgroundColor: profile.colour,
                        }}
                        aria-hidden="true"
                    >
                        {profile.emoji || profile.name.slice(0, 1)}
                    </span>
                    <span class="profile-name">{asName(profile.name)}</span>
                    {profile.kids || profile.hasPin ? (
                        <span class="profile-hint" aria-hidden="true">
                            {profile.kids ? 'Unavailable' : 'PIN required'}
                        </span>
                    ) : null}
                </button>
            ))}
        </div>
    );
}

function ProfileFeedback({
    busy,
    opening,
    error,
    session,
    recover,
}: {
    busy: boolean;
    opening?: ServerProfile;
    error: string;
    session: ProfileSession;
    recover?: () => void;
}) {
    return (
        <>
            {busy && opening && (
                <div class="profile-opening" role="status" aria-live="polite">
                    <span>Opening profile: {asName(opening.name)}</span>
                </div>
            )}
            {(error || session.listError) && (
                <p class="profile-status" role="alert">
                    {error || session.listError}
                </p>
            )}
            {session.reauthorizationRequired && recover && (
                <div class="filters profile-retry">
                    <button
                        data-focus="profile:reauthorize"
                        disabled={busy}
                        onClick={recover}
                    >
                        Sign in again
                    </button>
                </div>
            )}
            {session.listFailed && (
                <div class="filters profile-retry">
                    <button
                        aria-label="Retry server profiles"
                        disabled={busy}
                        onClick={session.refreshProfiles}
                    >
                        Retry
                    </button>
                </div>
            )}
        </>
    );
}
