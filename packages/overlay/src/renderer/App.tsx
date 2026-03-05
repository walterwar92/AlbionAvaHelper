import React from 'react';
import { OverlayContainer } from './components/overlay/OverlayContainer';
import { SettingsPanel } from './components/settings/SettingsPanel';

/**
 * Root app component.
 * Routes between overlay view and settings view based on hash.
 */
export const App: React.FC = () => {
  const isSettings = window.location.hash === '#/settings';

  if (isSettings) {
    return <SettingsPanel />;
  }

  return <OverlayContainer />;
};
