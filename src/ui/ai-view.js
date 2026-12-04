import { stopGenBtn } from './dom.js';
import { state } from '../app/state.js';

function hidePromptExportBoxes() {
  state.lastRulesExportPair = null;
  state.lastRulesExportInput = null;
  const rulesPanel = document.getElementById('rulesInputComparison');
  if (rulesPanel) rulesPanel.style.display = 'none';
  state.lastExportPair = null;
  state.lastStructuredExportInput = null;
  state.lastExportMode = 'legacy';
}

function showStopBtn() { stopGenBtn.style.display = 'inline-flex'; }

function hideStopBtn() { stopGenBtn.style.display = 'none'; }

export { hidePromptExportBoxes, showStopBtn, hideStopBtn };
