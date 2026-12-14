// The seats a brain sends to the panel (state.seats) and their reminder cards (for needsYou), from the local route
// config and the saved role picks. Shared by the starter brains and any other brain. Never throws.
import { loadRouteConfig } from './config.mjs';
import { providersFor } from './providers.mjs';
import { readRoleSettings } from './provider-settings.mjs';
import { seatList, seatCards } from './seats.mjs';

export function seatState({ config, now = Date.now() } = {}) {
  try {
    const c = config ?? loadRouteConfig();
    const seats = seatList(providersFor(c), { now });
    const picks = Object.entries(readRoleSettings(c)).filter(([, v]) => v && v !== 'auto').map(([role, v]) => ({ role, provider: v.provider }));
    return { seats, cards: seatCards(seats, { picks }) };
  } catch { return { seats: [], cards: [] }; }
}
