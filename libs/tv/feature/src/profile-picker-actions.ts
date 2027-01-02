import type { ProfileResumePrefetch } from './profile-resume-prefetch';

export function pickerActions(
    prefetch: ProfileResumePrefetch,
    setPickerOpen: (value: boolean) => void,
    refreshList: () => void
) {
    const refreshProfiles = () => {
        prefetch.discard();
        refreshList();
    };
    return {
        openPicker: () => {
            setPickerOpen(true);
            refreshProfiles();
        },
        closePicker: () => {
            prefetch.discard();
            setPickerOpen(false);
        },
        refreshProfiles,
    };
}
