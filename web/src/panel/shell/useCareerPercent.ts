import { useQuery } from '@tanstack/react-query';
import { fetchRequirements } from '../../lib/api.ts';
import { careerPercent } from '../format.ts';

// The official Carrera percentage: credits taken over credits required at the
// root of the pensum. It is a read of what the last sync stored (never the
// portal). While it loads, or when either number is unknown, it is null and the
// navigation shows the label alone: it never shows a zero it does not have.
export function useCareerPercent(): number | null {
  const { data } = useQuery({
    queryKey: ['requirements', 'panel-career'],
    queryFn: () => fetchRequirements(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return careerPercent(data?.tree?.units);
}
