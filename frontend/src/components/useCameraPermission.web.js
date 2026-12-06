import { useCallback } from 'react';

export default function useCameraPermission() {
  const requestPermission = useCallback(async () => false, []);
  return { hasPermission: false, requestPermission };
}
