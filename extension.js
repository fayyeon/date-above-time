import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {UnlockDialog} from 'resource:///org/gnome/shell/ui/unlockDialog.js';

const CLOCK_RAISE_FRACTION = 0.25;

export default class DateAboveTimeExtension extends Extension {
    enable() {
        this._injectionManager = new InjectionManager();
        this._dialogStates = new WeakMap();
        this._stackDialogs = new WeakMap();

        this._injectionManager.overrideMethod(UnlockDialog.prototype, '_init', originalMethod => {
            const extension = this;

            return function (...args) {
                originalMethod.call(this, ...args);
                extension._applyToDialog(this);
            };
        });

        this._injectionManager.overrideMethod(UnlockDialog.prototype, '_setTransitionProgress', originalMethod => {
            const extension = this;

            return function (progress) {
                extension._resetClockTranslation(this);
                originalMethod.call(this, progress);
                extension._applyToDialog(this, this._clock?.translation_y);
            };
        });

        // Reapply the clock-only offset after Shell.Stack lays out its children.
        this._injectionManager.overrideMethod(Shell.Stack.prototype, 'allocate', originalMethod => {
            const extension = this;

            return function (...args) {
                const result = originalMethod.call(this, ...args);
                const dialog = extension._stackDialogs.get(this);
                if (dialog)
                    extension._applyToDialog(dialog);
                return result;
            };
        });

        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._applyToDialog(Main.screenShield?._dialog);
        });
        this._lockScreenShownId = Main.screenShield?.connect('lock-screen-shown', () => {
            this._applyToDialog(Main.screenShield?._dialog);
        }) ?? 0;

        this._applyToDialog(Main.screenShield?._dialog);
    }

    disable() {
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        if (this._lockScreenShownId) {
            Main.screenShield.disconnect(this._lockScreenShownId);
            this._lockScreenShownId = 0;
        }

        this._injectionManager?.clear();
        this._injectionManager = null;

        this._restoreDialog(Main.screenShield?._dialog);
        this._stackDialogs = null;
        this._dialogStates = null;
    }

    _applyToDialog(dialog, baseTranslationY = undefined) {
        const clock = dialog?._clock;
        const stack = dialog?._stack;
        if (!clock || !stack)
            return;

        this._stackDialogs.set(stack, dialog);

        let state = this._dialogStates.get(dialog);
        if (!state) {
            state = {
                dateIndex: clock.get_children().indexOf(clock._date),
                baseTranslationY: baseTranslationY ?? clock.translation_y,
            };
            this._dialogStates.set(dialog, state);

            // Restore GNOME's locale-formatted time in case an earlier version
            // of this extension had hidden the day-period marker.
            clock._time.text = clock._wallClock.clock.trim();
        } else if (baseTranslationY !== undefined) {
            state.baseTranslationY = baseTranslationY;
        }

        if (clock._date && clock._time && clock.get_children().indexOf(clock._date) !== 0)
            clock.set_child_at_index(clock._date, 0);

        const screenHeight = Main.layoutManager.primaryMonitor?.height ?? global.stage.height;
        const progress = stack.progress ?? 0;
        clock.translation_y = state.baseTranslationY - Math.round(
            screenHeight * CLOCK_RAISE_FRACTION * (1 - progress));
    }

    _resetClockTranslation(dialog) {
        const state = dialog && this._dialogStates?.get(dialog);
        if (state)
            dialog._clock.translation_y = state.baseTranslationY;
    }

    _restoreDialog(dialog) {
        if (!dialog || !this._dialogStates)
            return;

        const state = this._dialogStates.get(dialog);
        if (!state)
            return;

        const clock = dialog._clock;
        if (clock._date && state.dateIndex >= 0)
            clock.set_child_at_index(clock._date, state.dateIndex);

        clock.translation_y = state.baseTranslationY;
        this._stackDialogs?.delete(dialog._stack);
        this._dialogStates.delete(dialog);
    }
}
