import { useMemo } from 'react';
import { connectionQrUri } from '../../utils/qrCode';

// QR code for a student's parent connection code, drawn in the browser.
const ConnectionQr = ({ code, alt, ...imgProps }) => {
    const src = useMemo(() => connectionQrUri(code), [code]);
    return <img src={src} alt={alt} {...imgProps} />;
};

export default ConnectionQr;
