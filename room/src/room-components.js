import { createComponent } from '@iwsdk/core';

/** An agent's orb. OrbSystem makes every orb pulse. */
export const Orb = createComponent('Orb', {});
/** The room's floor. SpaceSystem paints it in the colour of the space and can switch it off. */
export const FloorDisc = createComponent('FloorDisc', {});
/** The grab bar under the chat panel. HandleSystem keeps the panel with it. */
export const PanelHandle = createComponent('PanelHandle', {});
