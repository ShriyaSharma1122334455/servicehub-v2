import { API_BASE, authFetch } from './session';

const API_BASE_URL = `${API_BASE}/api`;

export type ApiResponse<T> = {
  success: boolean;
  data?: T;
  error?: string;
};

async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const url = `${API_BASE_URL}${endpoint}`;

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    // Caller-supplied headers override the defaults (e.g. X-User-Email)
    ...options.headers,
  };

  try {
    // authFetch adds the access token and refreshes it if it has expired.
    const response = await authFetch(url, {
      ...options,
      headers,
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        success: false,
        error: data.error || `HTTP error ${response.status}`,
      };
    }

    return {
      success: true,
      data: data.data || data,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Network error',
    };
  }
}

/**
 * POST multipart/form-data (e.g. visual assessment). Does not set Content-Type
 * so the browser sets the boundary automatically.
 */
export async function postFormData<T>(endpoint: string, formData: FormData) {
  const url = `${API_BASE_URL}${endpoint}`;

  try {
    const response = await authFetch(url, {
      method: "POST",
      body: formData,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const body = data as { error?: string; message?: string; code?: string };
      return {
        success: false as const,
        code: body.code,
        error:
          body.error ||
          body.message ||
          `Something went wrong on our side (error ${response.status}). Please try again.`,
      };
    }

    const payload = data as { success?: boolean; data?: T };
    return {
      success: true as const,
      data: (payload.data ?? data) as T,
    };
  } catch (error) {
    return {
      success: false as const,
      code: undefined,
      error: error instanceof Error ? error.message : "Network error",
    };
  }
}

export default fetchApi;
