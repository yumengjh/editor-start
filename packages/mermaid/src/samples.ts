/** What one can begin with: a small diagram of each of the common kinds. */
export interface Sample {
	/** Its name is `mermaid.kinds.<key>`. */
	key: string;
	en: string;
	zh: string;
}

export const SAMPLES: Sample[] = [
	{
		key: "flowchart",
		en: "flowchart TD\n    A[Start] --> B{Is it done?}\n    B -->|Yes| C[Finish]\n    B -->|No| D[Go on]\n    D --> B",
		zh: "flowchart TD\n    A[开始] --> B{做完了吗?}\n    B -->|是| C[结束]\n    B -->|否| D[继续]\n    D --> B",
	},
	{
		key: "sequence",
		en: "sequenceDiagram\n    participant A as Phone\n    participant B as Server\n    A->>B: Ask\n    B-->>A: Answer",
		zh: "sequenceDiagram\n    participant A as 手机\n    participant B as 服务器\n    A->>B: 请求\n    B-->>A: 回答",
	},
	{
		key: "mindmap",
		en: "mindmap\n  root((Topic))\n    One\n      Detail\n    Two\n    Three",
		zh: "mindmap\n  root((主题))\n    第一点\n      细节\n    第二点\n    第三点",
	},
	{
		key: "gantt",
		en: "gantt\n    dateFormat YYYY-MM-DD\n    axisFormat %m/%d\n    section Plan\n    Design :a, 2027-01-04, 5d\n    Build :b, after a, 8d\n    Test :after b, 4d",
		zh: "gantt\n    dateFormat YYYY-MM-DD\n    axisFormat %m/%d\n    section 计划\n    设计 :a, 2027-01-04, 5d\n    开发 :b, after a, 8d\n    测试 :after b, 4d",
	},
	{
		key: "state",
		en: "stateDiagram-v2\n    [*] --> Idle\n    Idle --> Running: start\n    Running --> Idle: stop\n    Running --> [*]: done",
		zh: "stateDiagram-v2\n    [*] --> 空闲\n    空闲 --> 运行: 开始\n    运行 --> 空闲: 停下\n    运行 --> [*]: 完成",
	},
	{
		key: "class",
		en: "classDiagram\n    Animal <|-- Duck\n    Animal : +int age\n    Animal : +eat()\n    class Duck {\n        +swim()\n    }",
		zh: "classDiagram\n    Animal <|-- Duck\n    Animal : +int age\n    Animal : +eat()\n    class Duck {\n        +swim()\n    }",
	},
	{
		key: "er",
		en: "erDiagram\n    USER ||--o{ NOTE : writes\n    NOTE {\n        string title\n        date updated\n    }",
		zh: "erDiagram\n    USER ||--o{ NOTE : 写\n    NOTE {\n        string title\n        date updated\n    }",
	},
	{
		key: "timeline",
		en: "timeline\n    2025 : Idea\n    2026 : First version\n    2027 : Many users",
		zh: "timeline\n    2025 : 想法\n    2026 : 第一版\n    2027 : 很多人在用",
	},
	{
		key: "pie",
		en: 'pie\n    "Reading" : 45\n    "Writing" : 35\n    "Other" : 20',
		zh: 'pie\n    "阅读" : 45\n    "写作" : 35\n    "其他" : 20',
	},
];
