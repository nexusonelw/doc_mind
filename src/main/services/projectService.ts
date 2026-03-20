/**
 * Project Service - 项目管理服务
 * 使用SQLite数据库存储项目信息
 */
import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'fs'
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { DatabaseService, Project as DBProject } from './databaseService'

export interface Project {
  id: string
  name: string
  description?: string
  createdAt: string
  updatedAt: string
  documentCount: number
}

class ProjectService {
  private static instance: ProjectService
  private dataDir: string

  private constructor() {
    this.dataDir = join(app.getPath('userData'), 'data')
    this.ensureDataDir()
  }

  public static getInstance(): ProjectService {
    if (!ProjectService.instance) {
      ProjectService.instance = new ProjectService()
    }
    return ProjectService.instance
  }

  private ensureDataDir(): void {
    if (!existsSync(this.dataDir)) {
      mkdirSync(this.dataDir, { recursive: true })
    }
  }

  public listProjects(): Project[] {
    try {
      const dbProjects = DatabaseService.getInstance().getProjects()
      return dbProjects.map(p => ({
        id: p.id,
        name: p.name,
        description: p.description,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        documentCount: DatabaseService.getInstance().getDocumentCount(p.id)
      }))
    } catch (error) {
      log.error('Failed to list projects:', error)
      return []
    }
  }

  public createProject(name: string, description?: string): Project {
    const now = new Date().toISOString()
    
    const project: DBProject = {
      id: uuidv4(),
      name,
      description: description || '',
      created_at: now,
      updated_at: now
    }

    // 创建项目目录
    const projectDir = join(this.dataDir, 'projects', project.id)
    mkdirSync(join(projectDir, 'documents'), { recursive: true })
    mkdirSync(join(projectDir, 'vectors'), { recursive: true })
    mkdirSync(join(projectDir, 'chat'), { recursive: true })

    // 保存到数据库
    DatabaseService.getInstance().createProject(project)

    log.info(`Created project: ${project.name} (${project.id})`)
    
    return {
      id: project.id,
      name: project.name,
      description: project.description,
      createdAt: project.created_at,
      updatedAt: project.updated_at,
      documentCount: 0
    }
  }

  public getProject(projectId: string): Project | null {
    try {
      const project = DatabaseService.getInstance().getProject(projectId)
      if (project) {
        return {
          id: project.id,
          name: project.name,
          description: project.description,
          createdAt: project.created_at,
          updatedAt: project.updated_at,
          documentCount: DatabaseService.getInstance().getDocumentCount(projectId)
        }
      }
      return null
    } catch (error) {
      log.error('Failed to get project:', error)
      return null
    }
  }

  public updateProject(projectId: string, data: Partial<Project>): Project | null {
    try {
      DatabaseService.getInstance().updateProject(projectId, {
        name: data.name,
        description: data.description
      })
      return this.getProject(projectId)
    } catch (error) {
      log.error('Failed to update project:', error)
      return null
    }
  }

  public deleteProject(projectId: string): boolean {
    try {
      // 删除项目目录
      const projectDir = join(this.dataDir, 'projects', projectId)
      if (existsSync(projectDir)) {
        this.deleteDirectory(projectDir)
      }

      // 从数据库删除
      DatabaseService.getInstance().deleteProject(projectId)

      log.info(`Deleted project: ${projectId}`)
      return true
    } catch (error) {
      log.error('Failed to delete project:', error)
      return false
    }
  }

  private deleteDirectory(dirPath: string): void {
    if (existsSync(dirPath)) {
      readdirSync(dirPath).forEach(file => {
        const curPath = join(dirPath, file)
        if (statSync(curPath).isDirectory()) {
          this.deleteDirectory(curPath)
        } else {
          unlinkSync(curPath)
        }
      })
    }
  }

  public getProjectDir(projectId: string): string {
    return join(this.dataDir, 'projects', projectId)
  }

  public getDocumentsDir(projectId: string): string {
    return join(this.getProjectDir(projectId), 'documents')
  }

  public getVectorsDir(projectId: string): string {
    return join(this.getProjectDir(projectId), 'vectors')
  }

  public getChatDir(projectId: string): string {
    return join(this.getProjectDir(projectId), 'chat')
  }
}

export { ProjectService }