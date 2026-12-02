import { initializeApp } from './app/events.js';
import './ui/theme.js';
import { initializeSelects } from './ui/selects.js';
import { initializeExperience } from './ui/experience.js';
import { initializeDisclosures } from './ui/disclosure.js';
import { initializeSegments } from './ui/segments.js';

initializeApp();
initializeSelects();
initializeSegments();
initializeExperience();
initializeDisclosures();
