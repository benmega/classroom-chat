import React from 'react';
import { Link } from 'react-router-dom';
import { Home, ArrowLeft } from 'lucide-react';

import youShallNotPassImage from '../../assets/you_shall_not_pass.png';
import './AccessDenied.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useGoBack from '../../hooks/useGoBack';

// `as`: a page already inside the layout's <main> passes "div"
const AccessDenied = ({ as = 'main' }) => {
  const Root = as;
  useDocumentTitle('Access denied');
  const goBack = useGoBack('/chat');
  return (
    <Root className="access-denied-page">
      <div className="access-denied-page-card">
        
        <img 
          src={youShallNotPassImage} 
          alt="You Shall Not Pass" 
          className="access-denied-img"
        />

        <h1 className="access-denied-title">
          YOU SHALL NOT PASS! 🧙‍♂️
        </h1>
        
        <p className="access-denied-text">
          The dark fire will not avail you, flame of Udûn! This is a restricted area. 
          Return to the shadows... or just go back to the homepage.
        </p>
        
        <div className="access-denied-actions">
          <Link to="/chat" className="access-denied-btn-home">
            <Home size={20} />
            Return Home
          </Link>
          
          <button 
            onClick={goBack}
            className="access-denied-btn-back"
          >
            <ArrowLeft size={20} />
            Go Back
          </button>
        </div>
      </div>
    </Root>
  );
};

export default AccessDenied;

