import { useRef, useState } from 'preact/hooks';
import type { UserDataRepository } from '@iptvnator/tv/data-access';
import type {
    ServerProfile,
    ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import { bindingOf } from './profile-discovery';

/** A no-op is only a dismissal of the already verified named adult view.
 * Neither a remembered card nor persisted data authorizes another scope. */
export function useProfileReselectPolicy() {
    const [profiles, setProfiles] = useState<ServerProfileList>();
    const [refresh, setRefresh] = useState(0);
    const requested = useRef(0);
    const fresh = useRef<{ binding: string; list: ServerProfileList }>();
    const active = useRef<{
        owner: number;
        binding: string;
        id: string;
        scope: string;
    }>();
    const pending = useRef<number>();
    const refreshList = () => {
        fresh.current = undefined;
        setRefresh(++requested.current);
    };
    const publishProfiles = (list?: ServerProfileList, binding?: string) => {
        if (refresh !== requested.current) return;
        fresh.current =
            list?.enabled && binding ? { list, binding } : undefined;
        setProfiles(list);
    };
    const remember = (repo?: UserDataRepository) => {
        const profile = repo?.activeProfile;
        const binding = bindingOf(repo?.data.library);
        active.current =
            repo && profile && binding
                ? {
                      owner: repo.owner,
                      binding,
                      id: profile.id,
                      scope: profile.scope,
                  }
                : undefined;
    };
    const reselect = (
        id: string,
        repo: UserDataRepository | undefined,
        listed: string | undefined,
        close: () => void
    ) => {
        const verified = active.current;
        const discovery = fresh.current;
        const current = repo?.activeProfile;
        const row = discovery?.list.profiles.find(
            (profile) => profile.id === id
        );
        if (
            pending.current !== undefined ||
            !verified ||
            !discovery ||
            !repo ||
            id !== verified.id ||
            !sameUnprotectedProfile(current, id, verified.scope) ||
            !sameUnprotectedProfile(row, id, verified.scope) ||
            !repo.owns(verified.owner) ||
            verified.binding !== listed ||
            discovery.binding !== listed ||
            bindingOf(repo.data.library) !== listed
        )
            return false;
        close();
        return true;
    };
    return {
        profiles,
        refresh,
        refreshList,
        publishProfiles,
        remember,
        reselect,
        begin: (attempt: number) => {
            pending.current = attempt;
        },
        finish: (attempt: number) => {
            if (pending.current === attempt) pending.current = undefined;
        },
    };
}

function sameUnprotectedProfile(
    profile: ServerProfile | undefined,
    id: string,
    scope: string
) {
    return (
        !!profile &&
        profile.id === id &&
        profile.scope === scope &&
        !profile.kids &&
        !profile.hasPin
    );
}
