'use strict';
// The selectable venues. NOCTURNE is the default; anything unknown resolves to it.

const VENUE_REGISTRY = Object.freeze({
    nocturne: Object.freeze({ id: 'nocturne', name: 'NOCTURNE', roomSuffix: '' }),
    gashouder: Object.freeze({ id: 'gashouder', name: 'Gashouder', roomSuffix: '' }),
    // Paradiso has its own floor plan, so its guests must never share a room with another venue's coordinates.
    paradiso: Object.freeze({ id: 'paradiso', name: 'Paradiso Amsterdam', roomSuffix: '~paradiso' })
});

const Venues = Object.freeze({
    ids: Object.freeze(Object.keys(VENUE_REGISTRY)),
    isKnown: id => Object.hasOwn(VENUE_REGISTRY, id),
    resolve: id => (Object.hasOwn(VENUE_REGISTRY, id) ? id : 'nocturne'),
    name: id => (VENUE_REGISTRY[id] || VENUE_REGISTRY.nocturne).name,
    roomSuffix: id => (VENUE_REGISTRY[id] || VENUE_REGISTRY.nocturne).roomSuffix,
    /** The relay room a venue joins for a room the guest named. Relay names cap at 64 characters. */
    relayRoom(id, room) {
        const suffix = this.roomSuffix(id);
        return suffix ? `${String(room).slice(0, 64 - suffix.length)}${suffix}` : String(room);
    },
    /** Whether a venue's guests may stand in this relay room; live-event overflow rooms are venue-neutral. */
    acceptsRoom(id, relayRoom) {
        return /^private-live-/.test(String(relayRoom)) || this.localRoom(id, relayRoom) !== null;
    },
    /** The guest-facing name of a relay room, or null when the room belongs to another venue's namespace. */
    localRoom(id, relayRoom) {
        const room = String(relayRoom);
        const suffix = this.roomSuffix(id);
        if (suffix) return room.endsWith(suffix) ? room.slice(0, -suffix.length) : null;
        return Object.values(VENUE_REGISTRY).some(venue => venue.roomSuffix && room.endsWith(venue.roomSuffix)) ? null : room;
    }
});

window.Venues = Venues;
