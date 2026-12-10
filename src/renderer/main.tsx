import '@fontsource-variable/inter';
import './theme.css';
import './exchange/job-gate';   // very first: while a job takes the window nothing but its box gets a key
import './exchange/jobs-store';   // the jobs now running are read when the page loads (a reloaded page gets its veil and line back)
import './form/typing-gate';   // first: its window listeners come before every other (shortcuts too)
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { App } from './App';
import { i18n } from './i18n';
import { AppGuard } from './shell/ErrorGuard';
import { trackShift } from './shell/shift-key';
import './expr/domain-run';

trackShift(window); // B3 R4: Shift held at an opening bypasses the base's startup

createRoot(document.getElementById('root')!).render(
  <I18nextProvider i18n={i18n}>
    <AppGuard><App /></AppGuard>
  </I18nextProvider>,
);
