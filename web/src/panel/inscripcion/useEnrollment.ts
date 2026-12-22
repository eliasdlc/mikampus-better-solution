import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePanelQuery } from '../ahora/usePanelQuery.ts';
import { fetchEnrollment, savePlan, type PlanChoice } from './api.ts';

// One reading of Inscripción for all its pages, with the last one kept when the
// connection drops, and the one write: saving the plan in mikampus.
export function useEnrollment() {
  return usePanelQuery('inscripcion', fetchEnrollment);
}

export function useSavePlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (courses: PlanChoice[]) => savePlan(courses),
    onSuccess: (data) => client.setQueryData(['panel', 'inscripcion'], data),
  });
}
