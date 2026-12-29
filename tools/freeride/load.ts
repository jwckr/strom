// Zweite Rechnung in Arbeit pro Kurbelumdrehung. Keine Fahrgeschwindigkeit,
// Beschleunigung oder Leistung des Fahrers aus der ersten Rollenprobe übernehmen.
export function crankWatts(grade: number, rpm = 85, rearTeeth = 19) {
  const turnsPerSecond = rpm / 60
  const metresPerTurn = (50 * 2.105) / rearTeeth
  const heightPerTurn = (metresPerTurn * grade) / 100
  const liftingJ = 80 * 9.81 * heightPerTurn
  const rollingJ = 80 * 9.81 * 0.004 * metresPerTurn
  const airJ = 0.196 * metresPerTurn ** 3 * turnsPerSecond ** 2
  return ((liftingJ + rollingJ + airJ) * turnsPerSecond) / 0.97
}

// Exakte Sprungantwort zwischen zwei Änderungen. Ohne apply bleibt das Ziel
// auch bei Abbruch bestehen. Eine Bestätigung ist keine Kraftmessung.
export class Brake {
  private since = 0
  private start: number
  private target: number

  constructor(
    initial = 0,
    private readonly response: 'follow' | 'hold' = 'follow',
  ) {
    this.start = this.target = initial
  }

  at(ms: number) {
    const tauMs = 800
    return this.target + (this.start - this.target) * Math.exp((this.since - ms) / tauMs)
  }

  apply(ms: number, grade: number) {
    if (this.response === 'hold' || this.target === grade) return
    this.start = this.at(ms)
    this.since = ms
    this.target = grade
  }
}
