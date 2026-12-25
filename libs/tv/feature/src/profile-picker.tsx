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

export function ProfilePicker({ session }: { session: ProfileSession }) {
    const [choice, setChoice] = useState<ServerProfile>();
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const controller = useRef<AbortController>();
    const field = useRef<HTMLInputElement>(null);
    useEffect(() => () => controller.current?.abort(), []);
    useLayoutEffect(() => {
        if (choice) field.current?.focus();
    }, [choice]);
    useLayoutEffect(() => {
        if (!choice && session.profiles && !session.listing)
            restoreFocus(`profile:${session.profiles.profiles[0]?.id}`);
    }, [session.profiles, session.listing, choice]);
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
        if (busy || profile.kids) return;
        const abort = new AbortController();
        controller.current?.abort();
        controller.current = abort;
        // Keep an enabled cancellation target focused before disabling the form.
        document
            .querySelector<HTMLElement>(
                '.profile-picker .tv-dialog-header button'
            )
            ?.focus();
        setBusy(true);
        setError('');
        try {
            await session.select(profile.id, value, abort.signal);
        } catch (failure) {
            if (!abort.signal.aborted)
                setError(
                    failure instanceof ProfileCheckpointError
                        ? failure.message
                        : 'Could not open this profile. Check the PIN or server, then try again.'
                );
        } finally {
            if (!abort.signal.aborted) {
                setPin('');
                setBusy(false);
            }
        }
    }
    function choose(profile: ServerProfile) {
        if (busy || profile.kids) return;
        setError('');
        setPin('');
        if (profile.hasPin) setChoice(profile);
        else void confirm(profile, '');
    }
    return (
        <TvDialog
            title="Who's watching?"
            close={close}
            className="profile-picker"
        >
            {session.listing && <p role="status">Checking server profiles.</p>}
            {choice ? (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        void confirm(choice, pin);
                    }}
                >
                    <p>Unlock {asName(choice.name)}.</p>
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
                            disabled={busy}
                        />
                    </label>
                    <div class="filters">
                        <button
                            disabled={busy || !/^[0-9]{4,8}$/.test(pin)}
                            type="submit"
                        >
                            Unlock profile
                        </button>
                        <button
                            disabled={busy}
                            type="button"
                            onClick={() => {
                                setChoice(undefined);
                                setPin('');
                                setError('');
                            }}
                        >
                            Choose another profile
                        </button>
                    </div>
                </form>
            ) : (
                <>
                    {session.profiles ? (
                        <ProfileCards
                            profiles={session.profiles.profiles}
                            busy={busy}
                            choose={choose}
                        />
                    ) : !session.listing ? (
                        <p role="status">Server profiles are unavailable.</p>
                    ) : null}
                    <p class="muted">
                        Viewing history and favorites stay separate on this TV.
                        Each profile can choose whether to share favorites with
                        the server.
                    </p>
                </>
            )}
            {busy && <p role="status">Opening profile.</p>}
            {(error || session.listError) && (
                <p role="alert">{error || session.listError}</p>
            )}
            <div class="filters">
                {session.listFailed && (
                    <button disabled={busy} onClick={session.refreshProfiles}>
                        Retry server profiles
                    </button>
                )}
            </div>
        </TvDialog>
    );
}

function ProfileCards({
    profiles,
    busy,
    choose,
}: {
    profiles: ServerProfile[];
    busy: boolean;
    choose: (profile: ServerProfile) => void;
}) {
    return (
        <div class="profile-cards">
            {profiles.map((profile, index) => (
                <button
                    key={profile.id}
                    class="profile-card"
                    data-focus={`profile:${profile.id}`}
                    data-dialog-initial={index === 0 ? '' : undefined}
                    disabled={busy || profile.kids}
                    onClick={() => choose(profile)}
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
                    <span>{asName(profile.name)}</span>
                    {profile.kids ? (
                        <small>Not available on this TV</small>
                    ) : profile.hasPin ? (
                        <small>PIN required</small>
                    ) : null}
                </button>
            ))}
        </div>
    );
}
