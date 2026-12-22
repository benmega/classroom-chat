import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import useGoBack from './useGoBack';

const Page = () => {
    const goBack = useGoBack('/fallback');
    return <button onClick={goBack}>Back</button>;
};

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderAt = (entries, index) => render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
        <Routes>
            <Route path="/page" element={<><Page /><Where /></>} />
            <Route path="/other" element={<Where />} />
            <Route path="/fallback" element={<Where />} />
        </Routes>
    </MemoryRouter>
);

describe('useGoBack', () => {
    it('goes to the fallback when the page was the first entry', () => {
        renderAt(['/page'], 0);
        fireEvent.click(screen.getByText('Back'));
        expect(screen.getByTestId('where')).toHaveTextContent('/fallback');
    });

    it('goes back in history when the visitor arrived from another page', () => {
        renderAt(['/other', '/page'], 1);
        fireEvent.click(screen.getByText('Back'));
        expect(screen.getByTestId('where')).toHaveTextContent('/other');
    });
});
