const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL;

export const BACKEND_URL = (configuredApiUrl || 'https://manuapi.vildashnetwork.com/api').replace(/\/+$/, '');
