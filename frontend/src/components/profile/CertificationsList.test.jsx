import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CertificationsList from './CertificationsList';
import * as apiUrlModule from '../../utils/apiUrl';

describe('CertificationsList', () => {
    it('returns null if no certificates', () => {
        const { container } = render(<CertificationsList certificates={[]} />, { wrapper: MemoryRouter });
        expect(container.firstChild).toBeNull();
    });

    it('renders a certificate with a file as a link that opens it in a new tab', () => {
        vi.spyOn(apiUrlModule, 'getApiUrl').mockImplementation(path => `http://mock${path}`);

        const mockCerts = [
            {
                id: 1,
                status: 'approved',
                submitted_at: '2023-01-01T00:00:00Z',
                file_path: '/path/to/cert',
                achievement: {
                    name: 'Test Cert',
                    slug: 'test-cert'
                }
            }
        ];

        render(<CertificationsList certificates={mockCerts} />, { wrapper: MemoryRouter });

        expect(screen.getByText('Certifications')).toBeInTheDocument();
        const link = screen.getByRole('link', { name: /Test Cert/ });
        expect(link).toHaveClass('cert-item');
        expect(link).toHaveAttribute('href', 'http://mock/api/achievements/view_certificate/1');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('renders a certificate without a file as a plain item that is not a tab stop', () => {
        vi.spyOn(window, 'open').mockImplementation(() => {});
        const mockCerts = [
            {
                id: 2,
                status: 'approved',
                submitted_at: '2023-01-01T00:00:00Z',
                file_path: null,
                achievement: {
                    name: 'No File Cert',
                    slug: 'no-file'
                }
            }
        ];

        render(<CertificationsList certificates={mockCerts} />, { wrapper: MemoryRouter });

        const certItem = screen.getByText('No File Cert').closest('.cert-item');
        expect(certItem.tagName).toBe('DIV');
        expect(certItem).not.toHaveAttribute('role');
        expect(certItem).not.toHaveAttribute('tabindex');
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /No File Cert/ })).not.toBeInTheDocument();

        fireEvent.click(certItem);
        expect(window.open).not.toHaveBeenCalled();
    });

    it('puts only the certificates that have a file into the tab order', async () => {
        const user = userEvent.setup();
        const certs = [
            { id: 5, status: 'approved', submitted_at: '2023-01-01T00:00:00Z', file_path: null, achievement: { name: 'Plain Cert', slug: 'plain' } },
            { id: 6, status: 'approved', submitted_at: '2023-01-01T00:00:00Z', file_path: 'x', achievement: { name: 'Linked Cert', slug: 'linked' } },
        ];
        render(<CertificationsList certificates={certs} isOwner submitPath="/course-progress/student1" />, { wrapper: MemoryRouter });

        await user.tab();
        expect(screen.getByRole('link', { name: 'Submit Certificate' })).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('link', { name: /Linked Cert/ })).toHaveFocus();
    });

    it('has no "+" without a submit path', () => {
        const certs = [{ id: 10, status: 'approved', file_path: 'x', achievement: { name: 'Any Cert', slug: 'any' } }];
        render(<CertificationsList certificates={certs} />, { wrapper: MemoryRouter });

        expect(screen.queryByRole('link', { name: 'Submit Certificate' })).not.toBeInTheDocument();
    });

    it('formats the submitted date as month and year', () => {
        const certs = [
            { id: 3, status: 'approved', submitted_at: '2023-06-15T12:00:00Z', file_path: 'x', achievement: { name: 'Dated Cert', slug: 'dated' } },
        ];
        const { container } = render(<CertificationsList certificates={certs} />, { wrapper: MemoryRouter });

        expect(container.querySelector('.cert-date').textContent).toBe(
            new Date('2023-06-15T12:00:00Z').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
        );
    });

    it.each([null, undefined, '', 'not a date'])('shows no date instead of "Invalid Date" for %p', (submittedAt) => {
        const certs = [
            { id: 4, status: 'approved', submitted_at: submittedAt, file_path: 'x', achievement: { name: 'Undated Cert', slug: 'undated' } },
        ];
        const { container } = render(<CertificationsList certificates={certs} />, { wrapper: MemoryRouter });

        expect(screen.getByText('Undated Cert')).toBeInTheDocument();
        expect(container.querySelector('.cert-date')).toBeNull();
        expect(container).not.toHaveTextContent('Invalid Date');
        expect(container).not.toHaveTextContent('1970');
    });

    describe('review status', () => {
        const certs = [
            { id: 7, status: 'approved', submitted_at: '2023-01-01T00:00:00Z', file_path: 'x', achievement: { name: 'Earned Cert', slug: 'earned' } },
            { id: 8, status: 'pending', submitted_at: '2023-01-01T00:00:00Z', file_path: 'x', achievement: { name: 'Waiting Cert', slug: 'waiting' } },
            { id: 9, status: 'rejected', submitted_at: '2023-01-01T00:00:00Z', file_path: 'x', achievement: { name: 'Refused Cert', slug: 'refused' } },
        ];

        it('shows visitors only approved certificates', () => {
            render(<CertificationsList certificates={certs} />, { wrapper: MemoryRouter });

            expect(screen.getByText('Earned Cert')).toBeInTheDocument();
            expect(screen.queryByText('Waiting Cert')).not.toBeInTheDocument();
            expect(screen.queryByText('Refused Cert')).not.toBeInTheDocument();
        });

        it('offers only the owner the link to submit one', () => {
            const submit = { name: 'Submit Certificate' };
            const { rerender } = render(<CertificationsList certificates={certs} />, { wrapper: MemoryRouter });
            expect(screen.queryByRole('link', submit)).not.toBeInTheDocument();

            // An admin reading someone else's profile counts as owner, but has no page to submit from
            rerender(<CertificationsList certificates={certs} isOwner />);
            expect(screen.queryByRole('link', submit)).not.toBeInTheDocument();

            rerender(<CertificationsList certificates={certs} isOwner submitPath="/course-progress/student1" />);
            expect(screen.getByRole('link', submit)).toHaveAttribute('href', '/course-progress/student1');
        });

        it('shows nothing to visitors when none is approved', () => {
            const { container } = render(<CertificationsList certificates={certs.slice(1)} />, { wrapper: MemoryRouter });

            expect(container.firstChild).toBeNull();
        });

        it('shows the owner every submission with its status', () => {
            render(<CertificationsList certificates={certs} isOwner />, { wrapper: MemoryRouter });

            expect(screen.getByText('Earned Cert')).toBeInTheDocument();
            expect(screen.getByText('Waiting Cert').closest('.cert-item')).toHaveTextContent('Pending');
            expect(screen.getByText('Refused Cert').closest('.cert-item')).toHaveTextContent('Rejected');
            expect(screen.getByText('Earned Cert').closest('.cert-item')).not.toHaveTextContent(/Pending|Rejected/);
        });
    });
});
