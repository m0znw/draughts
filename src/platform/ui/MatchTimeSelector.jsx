import { TIME_CONTROLS } from '../../logic/matchClock';
import './MatchTimeSelector.css';

export default function MatchTimeSelector({ minutes, onChange, disabled = false }) {
  return <div className="match-time" role="group" aria-label="Time per player">
    <span className="match-time__label">Time per player</span>
    <div className="match-time__options">
      {TIME_CONTROLS.map(value => <button key={value} type="button" disabled={disabled}
        aria-pressed={minutes === value} onClick={() => onChange?.(value)}>{value} MIN</button>)}
    </div>
  </div>;
}
