import { asName, TvIcon } from '@iptvnator/tv/ui';
import { useEffect, useRef, useState } from 'preact/hooks';
import { mainNavigation } from './navigation';
import type { View } from './navigation';

/**
 * The icon rail. Under a pointer it opens to its full width, so a whole row
 * takes the click and the cursor can travel along a label. It opens when the
 * cursor enters the rail at rest and lasts while the cursor stays within the
 * open rail. Choosing a section closes it: the page under the labels is free
 * at once, and the rail opens again from its icons.
 */
export function MainRail({
    current,
    hidden,
    open,
    profile,
}: {
    current: View;
    hidden: boolean;
    open: (view: View) => void;
    profile?: {
        name: string;
        colour?: string;
        emoji?: string;
        open: () => void;
    };
}) {
    const [opened, setOpened] = useState(false);
    const aside = useRef<HTMLElement>(null);
    useEffect(() => {
        const moved = (event: MouseEvent) => {
            // Layout changes replay the last position with no movement.
            if (!event.movementX && !event.movementY) return;
            // The rail's own box: compact at rest, its open width while open.
            setOpened(
                (event.target as Element).closest?.('aside') === aside.current
            );
        };
        const left = () => setOpened(false);
        document.addEventListener('mousemove', moved);
        document.documentElement.addEventListener('mouseleave', left);
        return () => {
            document.removeEventListener('mousemove', moved);
            document.documentElement.removeEventListener('mouseleave', left);
        };
    }, []);
    return (
        <aside
            ref={aside}
            hidden={hidden}
            class={opened ? 'rail-open' : undefined}
        >
            <div class="wordmark">
                ip<span>tv</span>
            </div>
            <nav aria-label="Main navigation">
                {profile && (
                    <button
                        data-focus="nav:profile"
                        aria-label={`Switch profile: ${asName(profile.name)}`}
                        onClick={() => {
                            setOpened(false);
                            profile.open();
                        }}
                    >
                        <span class="nav-icon" aria-hidden="true">
                            {profile.colour ? (
                                <span
                                    class="nav-profile-avatar"
                                    style={{ backgroundColor: profile.colour }}
                                >
                                    {profile.emoji || profile.name.slice(0, 1)}
                                </span>
                            ) : (
                                <TvIcon name="profile" />
                            )}
                        </span>
                        <span class="nav-label">{asName(profile.name)}</span>
                    </button>
                )}
                {mainNavigation.map(([view, label]) => (
                    <button
                        data-focus={`nav:${view}`}
                        aria-current={current === view ? 'page' : undefined}
                        onClick={() => {
                            setOpened(false);
                            open(view);
                        }}
                    >
                        <span class="nav-icon" aria-hidden="true">
                            <TvIcon name={view} />
                        </span>
                        <span class="nav-label">{label}</span>
                    </button>
                ))}
            </nav>
        </aside>
    );
}
