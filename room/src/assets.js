import { AssetType, defineAssets } from '@iwsdk/core';
import { createFloor } from './scene-assets/floor.scene-asset.js';
import { createGrabBar } from './scene-assets/grab-bar.scene-asset.js';
import { createOrb } from './scene-assets/orb.scene-asset.js';

const panel = (file, name) => ({ url: `${import.meta.env.BASE_URL}ui/${file}`, type: AssetType.UIKitML, name });

export default defineAssets({
  floor: createFloor(),
  orb: createOrb(),
  'grab-bar': createGrabBar(),
  'main-panel': panel('main-panel.uikitml', 'Chat panel'),
  'settings-panel': panel('settings-panel.uikitml', 'Settings panel'),
});
