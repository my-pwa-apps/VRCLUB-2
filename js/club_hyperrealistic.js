'use strict';
// Final public class assembled from the focused VRClub method layers.
class VRClub extends VRClubAudioCrowd {}

Object.assign(VRClub.prototype, window.GashouderVenue, window.GashouderExperience, window.LEDPatterns, window.VenueDressing, window.Mezzanine, window.CityDistrict, window.VJDesk, window.CharacterStyles, window.PersonalAppearance, window.GuestExperience, window.SessionExperience, window.ParadisoVenue, window.ParadisoFloorSpots, window.ParadisoAir, window.ParadisoBuilding, window.ParadisoLighting, window.ParadisoExperience);
window.VRClub = VRClub;

// Instantiated by js/ui-init.js only after the splash-screen user gesture.
