/**
 * The moment of the GUI, with all its languages.
 *
 * The single locale files (`moment/locale/de`) register themselves on the moment they require. Vite
 * bundles them as their own entry, so they get a copy of moment and the registration lands nowhere -
 * `moment.locale('de')` then quietly stays English. The build with the locales inside is one module,
 * so this cannot happen: every view of the admin takes its moment from here.
 */
import moment from 'moment/min/moment-with-locales';

import { I18n } from '@iobroker/gui-components';

/**
 * Let moment speak the language of the installation.
 *
 * Moment starts in English and stays there until somebody says otherwise, and a German admin should
 * not read `Sep 7th` in a column that says `Gekommen um`.
 *
 * @param language the language of the adapter, empty means the one of the admin
 */
export function setMomentLocale(language?: string): void {
    const lang = language || I18n.getLanguage() || 'en';
    moment.locale(lang === 'en' ? 'en-gb' : lang);
}

export { moment };
export default moment;
