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
        Observer([Observer])
    end

    %% External Services
    subgraph ExternalServices ["External Services"]
        Cognito[("AWS Cognito\n(parent accounts)")]
        ExternalPlatforms[("External Coding Platforms\n(CodeCombat, Ozaria)")]
        AWSServices[("S3 uploads and notes buckets,\nSES, CloudWatch")]
        OpenAI["OpenAI API"]
        Transcriber["Transcriber Lambda"]
        Forwarder["Mail forwarder Lambda\n(inbound mail to Gmail)"]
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
    Observer -->|HTTPS| CloudFront
    
    CloudFront -->|Loads| React

    Axios -->|REST API Calls| Nginx
    SocketClient <-->|Real-time Events| Nginx
    
    Nginx -->|API Requests| FlaskAPI
    Nginx -->|WebSocket Upgrade| SocketServer

    FlaskAPI -->|Reads/Writes| SQLite
    SocketServer -->|Reads/Writes| SQLite
    FlaskAPI -->|Stores Uploads| FileSystem

    Auth <-->|Parent sign-in| Cognito
    ExternalPlatforms -->|Bookmarklet submit| Nginx
    FlaskAPI -->|Videos, note images, email, metrics| AWSServices
    FlaskAPI -->|Comment drafts| OpenAI
    AWSServices -->|Video upload event| Transcriber
    Transcriber -->|Transcript webhook| Nginx
    AWSServices -->|Received mail| Forwarder
    Forwarder -->|Sends via SES| AWSServices
    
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
    
    class Cognito,ExternalPlatforms,AWSServices,OpenAI,Transcriber,Forwarder external;
    class Student,Teacher,Parent,Observer user;
    class React,State,SocketClient,Axios frontend;
    class FlaskAPI,SocketServer,Scheduler,Auth backend;
    class SQLite,FileSystem db;
    class CloudFront,S3Bucket edge;
```

---

## More detail

- Stack: [README](../README.md#stack).
- Flask app and React app: [backend_design.md](backend_design.md), [frontend_design.md](frontend_design.md).
- The backend runs as a single gunicorn worker: [Single-process assumptions](infrastructure_and_devops.md#single-process-assumptions).
- CI/CD: [infrastructure_and_devops.md](infrastructure_and_devops.md#6-cicd-github-actions).
