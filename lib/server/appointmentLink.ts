// After /api/sync applied an estimate started from a booked visit (EstimateDraft.appointmentId),
// the visit is linked to it (appointments.estimate_id, set only while it is empty) by the
// link_appointment_estimate function, with the signed-in user's client: the function checks the
// caller owns the estimate and is the visit's estimator (or the owner or the office).
//
// The link is a convenience for the office's list, never part of saving the estimate: whatever
// happens here (refused, already linked to another estimate, the function missing on an older
// database, no connection), the sync's answer is the same. Nothing about the visit is written to
// the estimate, its customer, its property or any quote.

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/** Links the visit to the estimate when the draft names one. True when it is linked to this estimate (newly or already). Never throws. */
export async function linkAppointmentEstimate(supabase: RpcClient, appointmentId: string | null | undefined, estimateId: string): Promise<boolean> {
  if (!appointmentId) return false;
  try {
    const { data, error } = await supabase.rpc('link_appointment_estimate', { p_appointment: appointmentId, p_estimate: estimateId });
    if (error) {
      console.warn(`[sync] could not link booked visit ${appointmentId} to estimate ${estimateId}: ${error.message}`);
      return false;
    }
    return data === true;
  } catch (e) {
    console.warn(`[sync] could not link booked visit ${appointmentId} to estimate ${estimateId}: ${(e as Error)?.message ?? String(e)}`);
    return false;
  }
}
