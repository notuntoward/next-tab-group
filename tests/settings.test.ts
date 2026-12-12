import { describe, expect, it, vi } from 'vitest';
import NextTabGroupPlugin, { NextTabGroupSettingTab } from '../main.ts';
import { MockApp } from './mocks/obsidian';
import type { App } from 'obsidian';

describe('NextTabGroupSettingTab getSettingDefinitions', () => {
    it('migrates the old group confirmation preference without overriding an explicit new preference', async () => {
        for (const [stored, expected] of [
            [{ confirmDedupeGroup: true }, true],
            [{ confirmDedupeGroup: true, alwaysShowDedupePicker: false }, false],
        ] as const) {
            const app = new MockApp();
            const plugin = new NextTabGroupPlugin(app as unknown as App, {} as never);
            vi.spyOn(plugin, 'loadData').mockResolvedValue(stored);
            await plugin.onload();
            expect(plugin.settings.alwaysShowDedupePicker).toBe(expected);
            plugin.onunload();
        }
    });
    it('returns declarative setting definitions grouped into three sections', async () => {
        const app = new MockApp();
        const plugin = new NextTabGroupPlugin(app as any, {} as any);
        await plugin.onload();
        const settingTab = (plugin as any).settingTab as NextTabGroupSettingTab;

        expect(settingTab).toBeDefined();
        const definitions = settingTab.getSettingDefinitions();

        expect(definitions).toHaveLength(3);
        expect(definitions[0].heading).toBe('Deduplicate tabs');
        expect(definitions[1].heading).toBe('Switch tabs');
        expect(definitions[2].heading).toBe('Tab highlighting');
    });

    it('defines expected controls for deduplicate and switch tabs sections', () => {
        const app = new MockApp();
        const plugin = new NextTabGroupPlugin(app as any, {} as any);
        const settingTab = new NextTabGroupSettingTab(app as any, plugin);
        const definitions = settingTab.getSettingDefinitions();

        const dedupeItems = definitions[0].items;
        expect(dedupeItems).toHaveLength(2);
        expect(dedupeItems[0].control.key).toBe('alwaysShowDedupePicker');
        expect(dedupeItems[0].control.type).toBe('toggle');

        const switchItems = definitions[1].items;
        expect(switchItems).toHaveLength(2);
        expect(switchItems[0].control.key).toBe('groupSwitchByContext');
        expect(switchItems[0].control.type).toBe('toggle');
        expect(switchItems[1].control.key).toBe('switchLeftRightNavigation');
        expect(switchItems[1].control.type).toBe('toggle');
    });

    it('handles active tab color visibility predicate and re-applies colors on control changes', async () => {
        const app = new MockApp();
        const plugin = new NextTabGroupPlugin(app as any, {} as any);
        const applySpy = vi.spyOn(plugin, 'applyActiveTabColors').mockImplementation(() => {});

        const settingTab = new NextTabGroupSettingTab(app as any, plugin);
        const definitions = settingTab.getSettingDefinitions();

        const colorGroup = definitions[2];
        const colorItems = colorGroup.items;
        expect(colorItems).toHaveLength(11);

        const enableToggle = colorItems[0];
        const lightPicker = colorItems[1];
        const darkPicker = colorItems[2];

        expect(enableToggle.control.key).toBe('colorActiveTabEnabled');
        expect(enableToggle.control.type).toBe('toggle');

        expect(lightPicker.control.key).toBe('activeTabColorLight');
        expect(lightPicker.control.type).toBe('color');

        expect(darkPicker.control.key).toBe('activeTabColorDark');
        expect(darkPicker.control.type).toBe('color');

        // Test visibility logic
        plugin.settings.colorActiveTabEnabled = false;
        expect(lightPicker.visible()).toBe(false);
        expect(darkPicker.visible()).toBe(false);

        plugin.settings.colorActiveTabEnabled = true;
        expect(lightPicker.visible()).toBe(true);
        expect(darkPicker.visible()).toBe(true);

        // Obsidian 1.14 has no per-control onChange: changes arrive via setControlValue.
        await settingTab.setControlValue('colorActiveTabEnabled', true);
        expect(applySpy).toHaveBeenCalledTimes(1);

        await settingTab.setControlValue('activeTabColorLight', '#ffffff');
        expect(applySpy).toHaveBeenCalledTimes(2);

        await settingTab.setControlValue('activeTabColorDark', '#000000');
        expect(applySpy).toHaveBeenCalledTimes(3);

        await settingTab.setControlValue('alwaysShowDedupePicker', true);
        expect(applySpy).toHaveBeenCalledTimes(3);
    });
});
