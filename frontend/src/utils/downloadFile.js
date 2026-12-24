import client from '../api/client';
import { getErrorMessage } from './apiError';

// With responseType 'blob' an error body arrives as a Blob too, so its JSON has to be read back.
const readError = async (error, fallback) => {
    const data = error?.response?.data;
    if (!(data instanceof Blob)) return getErrorMessage(error, fallback);
    try {
        return getErrorMessage({ response: { data: JSON.parse(await data.text()) } }, fallback);
    } catch {
        return fallback;
    }
};

/**
 * Saves the file at `url` under the name the server gives it (else `fallbackName`).
 * A refusal rejects with an Error carrying the server's message, so the page can show it
 * instead of being replaced by it, as a plain link would be.
 */
export const downloadFile = async (url, fallbackName) => {
    let response;
    try {
        response = await client.get(url, { responseType: 'blob' });
    } catch (error) {
        throw new Error(await readError(error, 'Download failed.'), { cause: error });
    }
    const disposition = response.headers?.['content-disposition'] || '';
    const objectUrl = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = /filename="?([^";]+)"?/i.exec(disposition)?.[1] || fallbackName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(objectUrl);
};
