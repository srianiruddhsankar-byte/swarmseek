// Three send-decision rules, mirroring the Python prototype's comms.py.
export function shouldSendV0(agentId, t, period) {
  return (t + agentId) % period === 0;
}

export function shouldSendV1(reading, mapEstimate, thresholdFixed) {
  if (mapEstimate == null) return true; // nothing known yet here -> worth sending
  return Math.abs(reading - mapEstimate) > thresholdFixed;
}

export function shouldSendV2(reading, mapEstimate, exploredFraction, switchPoint, low, high) {
  if (mapEstimate == null) return true;
  const threshold = exploredFraction < switchPoint ? low : high;
  return Math.abs(reading - mapEstimate) > threshold;
}