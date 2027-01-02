import './legacy-capabilities';
import {
    dismissBootSplash,
    installBootSplashInputGuard,
} from './startup-splash';
import { render } from 'preact';
import { startTvLog } from '@iptvnator/tv/data-access';
import { TvApp } from '@iptvnator/tv/feature';
import { currentTvPlatform, startTvLanguage } from '@iptvnator/tv/ui';
import { tvPlatformLabels } from '@iptvnator/tv/util';
import '@fontsource-variable/archivo/wght.css';
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import './symbol-fonts.css';
import './tokens.css';
import './theme.css';
import './horizontal-rail.css';
import './live-overlay.css';
import './programme-guide.css';
import './grid-guide.css';
import './detail-actions.css';
import './up-next.css';
import './player-bar.css';
const root = document.getElementById('app');
if (!root) throw new Error('Missing TV application root');
startTvLog({
    version: __TV_BUILD_INFO__.version,
    platform: tvPlatformLabels[currentTvPlatform()],
});
startTvLanguage();
installBootSplashInputGuard();
render(
    <TvApp buildInfo={__TV_BUILD_INFO__} onStartupReady={dismissBootSplash} />,
    root
);

import './settings.css';
import './dialog.css';
import './subtitle-style.css';
import './about.css';
import './focus.css';

import './legacy-layout.css';
import './profile-picker.css';
