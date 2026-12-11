package dev.fathom.config;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.security.SecurityScheme;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class OpenApiConfig {

    @Bean
    public OpenAPI fathomOpenApi() {
        return new OpenAPI()
                .info(new Info()
                        .title("Fathom API")
                        .version("0.1.0")
                        .description("Signal, verified. Code, fathomed. Developer signal radar, verification engine, and reading workbench."))
                .components(new Components()
                        .addSecuritySchemes("bearerAuth", new SecurityScheme()
                                .type(SecurityScheme.Type.HTTP)
                                .scheme("bearer")
                                .bearerFormat("JWT")
                                .description("Obtain a Bearer JWT via GitHub OAuth (GET /api/auth/github/login) or local admin login (POST /api/auth/login)")));
    }
}
