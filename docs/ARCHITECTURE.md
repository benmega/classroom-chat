# System Architecture

What runs where. Hosting details (origins, cookies, nginx, deploy, migrations) are in
[infrastructure_and_devops.md](infrastructure_and_devops.md).

```mermaid
flowchart TB
    %% External Users
    subgraph Users ["Users"]
        Student([Student])
        Teacher([Teacher/Admin])
        Parent([Parent])
    end

    %% External Services
    subgraph ExternalServices ["External Services"]
        Cognito[("AWS Cognito\n(SSO Auth)")]
        ExternalPlatforms[("External Coding Platforms\n(CodeCombat, Ozaria)")]
        AWSServices[("S3 uploads bucket, SES,\nCloudWatch")]
    end

    %% Infrastructure - AWS S3 & CloudFront
    subgraph AWSEdge ["AWS CloudFront & S3 (Frontend)"]
        CloudFront["CloudFront CDN\n(blossom.benmega.com)"]
        S3Bucket[("S3 Bucket\n(Static Assets)")]
        
        subgraph Frontend ["Frontend (React SPA)"]
            React["React 19 Application"]
            State["Zustand & React Query"]
            SocketClient["Socket.io Client"]
            Axios["Axios API Client"]
            React --- State
            React --- SocketClient
            React --- Axios
        end
        
        CloudFront -->|Fetches Assets| S3Bucket
    end

    %% Infrastructure - AWS EC2
    subgraph EC2 ["AWS EC2 Instance (Backend)"]
        Nginx["Nginx Reverse Proxy\n(api-blossom.benmega.com)"]
        
        subgraph Backend ["Backend (Flask App via Gunicorn)"]
            FlaskAPI["Flask API (Blueprints)"]
            SocketServer["Flask-SocketIO\n(gevent)"]
            Scheduler["Flask-APScheduler\n(Background Tasks)"]
            Auth["Auth & Sessions"]
            
            FlaskAPI --- Auth
            FlaskAPI --- SocketServer
            FlaskAPI --- Scheduler
        end
        
        subgraph Persistence ["Persistence Layer"]
            SQLite[("SQLite Database\n(prod_users.db)")]
            FileSystem[("File System\n(userData/, backups/)")]
        end
    end

    %% CI/CD
    subgraph CICD ["GitHub Actions (CI/CD)"]
        DeployFrontend["deploy-frontend.yml"]
        DeployAction["deploy.yml"]
        Gates["lint.yml, tests.yml\n(gate both deploys)"]
    end

    %% Connections
    Student -->|HTTPS| CloudFront
    Teacher -->|HTTPS| CloudFront
    Parent -->|HTTPS| CloudFront
    
    CloudFront -->|Loads| React

    Axios -->|REST API Calls| Nginx
    SocketClient <-->|Real-time Events| Nginx
    
    Nginx -->|API Requests| FlaskAPI
    Nginx -->|WebSocket Upgrade| SocketServer

    FlaskAPI -->|Reads/Writes| SQLite
    SocketServer -->|Reads/Writes| SQLite
    FlaskAPI -->|Stores Uploads| FileSystem

    Auth <-->|OAuth/SSO Tokens| Cognito
    ExternalPlatforms -->|Bookmarklet submit| Nginx
    FlaskAPI -->|Videos, email, metrics| AWSServices
    
    Scheduler -.->|Maintenance Tasks| SQLite
    
    Gates -.-> DeployFrontend
    Gates -.-> DeployAction
    DeployFrontend -.->|Uploads Build| S3Bucket
    DeployAction -.->|Automated Deployments via SSH| EC2

    %% Styling
    classDef external fill:#f9f,stroke:#333,stroke-width:2px;
    classDef user fill:#bbf,stroke:#333,stroke-width:2px;
    classDef frontend fill:#d4edda,stroke:#28a745,stroke-width:2px;
    classDef backend fill:#cce5ff,stroke:#007bff,stroke-width:2px;
    classDef db fill:#fff3cd,stroke:#ffc107,stroke-width:2px;
    classDef edge fill:#ffeeba,stroke:#ffc107,stroke-width:2px;
    
    class Cognito,ExternalPlatforms,AWSServices external;
    class Student,Teacher,Parent user;
    class React,State,SocketClient,Axios frontend;
    class FlaskAPI,SocketServer,Scheduler,Auth backend;
    class SQLite,FileSystem db;
    class CloudFront,S3Bucket edge;
```

---

## Components

- Frontend: React 19 SPA built with Vite, served from S3 through CloudFront at `blossom.benmega.com`.
  React Router 7 for routes, Zustand for global state (auth), TanStack Query for server state, Axios
  for REST with cookies, and a Socket.IO client for chat and live updates.
- Backend: one Flask 3 app (application factory) at `api-blossom.benmega.com`: blueprints per area,
  Flask-SocketIO on gevent with rooms per conversation, Flask-APScheduler running the session cleanup
  job, cookie sessions, Flask-WTF CSRF, Flask-Limiter and Cognito sign-in for parent accounts.
- Persistence: SQLite (`backend/instance/prod_users.db`) through SQLAlchemy; uploads on the EC2 disk in
  `userData/`. SQLite and the in-memory state keep the backend to a single gunicorn worker; see
  [Single-process assumptions](infrastructure_and_devops.md#single-process-assumptions).
- Request path: nginx terminates TLS and proxies API and `/socket.io` traffic to gunicorn
  (`GeventWebSocketWorker`) on `127.0.0.1:8000`.
- CI/CD: `lint.yml` and `tests.yml` run on pull requests and gate both deploy workflows on the `deploy`
  branch. `deploy-frontend.yml` publishes the SPA to S3, `deploy.yml` runs `deploy.sh` over SSH. See
  [infrastructure_and_devops.md](infrastructure_and_devops.md#6-cicd-github-actions).
